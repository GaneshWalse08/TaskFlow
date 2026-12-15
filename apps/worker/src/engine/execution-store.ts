import { storeArtifact, type Job, type Prisma, type PrismaClient } from '@taskflow/database';
import type { EventPublisher, QueueMessage } from '@taskflow/queue';
import { statusesThatCanBecome, type JobStatus } from '@taskflow/shared';
import type { JobResult } from './types.ts';

/** After this many lost workers in one run, the job itself is the likely cause. */
export const MAX_STALLS = 3;

// RUNNING is included because redelivery means the previous worker lost the job.
const CLAIMABLE: readonly JobStatus[] = [...statusesThatCanBecome('RUNNING'), 'RUNNING'];

export interface Claim {
  job: Job;
  executionId: string;
  attemptNumber: number;
  failedAttempts: number;
  startedAt: Date;
}

export type ClaimResult =
  | ({ kind: 'claimed' } & Claim)
  /** The message is out of date: the job was finished, cancelled, edited or deleted. */
  | { kind: 'stale' }
  /** The job kept losing its worker and has now been marked failed. */
  | { kind: 'abandoned' };

export interface Failure {
  code: string;
  message: string;
  timedOut: boolean;
  final: boolean;
}

/**
 * Every write a worker makes about a job. PostgreSQL decides who owns an attempt:
 * results are accepted only while the execution row is still RUNNING, so a worker
 * that froze and lost its job cannot overwrite the one that replaced it.
 */
export class ExecutionStore {
  readonly #prisma: PrismaClient;
  readonly #events: EventPublisher;
  readonly #maxStorageBytes: number;

  constructor(prisma: PrismaClient, events: EventPublisher, maxStorageBytes: number) {
    this.#prisma = prisma;
    this.#events = events;
    this.#maxStorageBytes = maxStorageBytes;
  }

  async claim({ jobId, dispatchVersion }: Omit<QueueMessage, 'traceId'>, workerId: string): Promise<ClaimResult> {
    let changed: Job | undefined;
    const result = await this.#prisma.$transaction(async (tx): Promise<ClaimResult> => {
      await lockJob(tx, jobId);
      const job = await tx.job.findUnique({ where: { id: jobId } });
      if (!job || job.dispatchVersion !== dispatchVersion || !CLAIMABLE.includes(job.status)) return { kind: 'stale' };

      const now = new Date();
      const run = { jobId, runNumber: job.runNumber };
      const open = await tx.jobExecution.findMany({ where: { ...run, status: 'RUNNING' }, select: { id: true, startedAt: true } });
      for (const { id, startedAt } of open) {
        await tx.jobExecution.update({
          where: { id },
          data: {
            status: 'STALLED',
            completedAt: now,
            durationMs: now.getTime() - startedAt.getTime(),
            errorCode: 'WORKER_LOST',
            errorMessage: 'The worker stopped responding. The job was given to another worker.',
          },
        });
      }

      const previous = await tx.jobExecution.findMany({ where: run, select: { status: true } });
      const count = (...statuses: string[]) => previous.filter(({ status }) => statuses.includes(status)).length;
      if (count('STALLED') >= MAX_STALLS) {
        changed = await tx.job.update({ where: { id: jobId }, data: { status: 'FAILED' } });
        return { kind: 'abandoned' };
      }

      const readyAt = job.queuedAt ?? job.scheduledAt ?? job.createdAt;
      const attemptNumber = previous.length + 1;
      const execution = await tx.jobExecution.create({
        data: {
          ...run,
          workerId,
          attemptNumber,
          startedAt: now,
          queueWaitMs: attemptNumber === 1 ? Math.max(0, now.getTime() - readyAt.getTime()) : null,
        },
      });
      changed = await tx.job.update({ where: { id: jobId }, data: { status: 'RUNNING', queuedAt: readyAt } });
      return {
        kind: 'claimed',
        job,
        executionId: execution.id,
        attemptNumber,
        failedAttempts: count('FAILED', 'TIMED_OUT'),
        startedAt: now,
      };
    });
    if (changed) this.#events.job(changed);
    return result;
  }

  /** Each method below returns false if the attempt no longer belongs to this worker. */
  succeed(claim: Claim, { output, file }: JobResult): Promise<boolean> {
    return this.#close(claim, 'COMPLETED', { status: 'COMPLETED' }, async (tx) => {
      const artifact =
        file &&
        (await storeArtifact(
          tx,
          { ...file, userId: claim.job.userId, kind: 'OUTPUT', executionId: claim.executionId },
          this.#maxStorageBytes,
        ));
      await tx.jobExecution.update({
        where: { id: claim.executionId },
        data: { output: artifact ? { ...output, artifactId: artifact.id } : output },
      });
    });
  }

  fail(claim: Claim, { code, message, timedOut, final }: Failure): Promise<boolean> {
    const status = timedOut ? 'TIMED_OUT' : 'FAILED';
    return this.#close(claim, final ? status : 'RETRYING', { status, errorCode: code, errorMessage: message });
  }

  /** Hands unfinished work back during shutdown. */
  release(claim: Claim): Promise<boolean> {
    return this.#close(claim, 'QUEUED', {
      status: 'INTERRUPTED',
      errorCode: 'WORKER_SHUTDOWN',
      errorMessage: 'The worker shut down before the job finished. The job was returned to the queue.',
    });
  }

  async #close(
    claim: Claim,
    jobStatus: JobStatus,
    execution: Prisma.JobExecutionUpdateManyMutationInput,
    alsoInTransaction?: (tx: Prisma.TransactionClient) => Promise<void>,
  ): Promise<boolean> {
    const closed = await this.#prisma.$transaction(async (tx) => {
      // Same lock order as claim(), so the two cannot deadlock.
      await lockJob(tx, claim.job.id);
      const completedAt = new Date();
      const { count } = await tx.jobExecution.updateMany({
        where: { id: claim.executionId, status: 'RUNNING' },
        data: { ...execution, completedAt, durationMs: completedAt.getTime() - claim.startedAt.getTime() },
      });
      if (count === 0) return false;
      await alsoInTransaction?.(tx);
      await tx.job.update({ where: { id: claim.job.id }, data: { status: jobStatus } });
      return true;
    });
    if (closed) this.#events.job({ ...claim.job, status: jobStatus });
    return closed;
  }
}

async function lockJob(tx: Prisma.TransactionClient, jobId: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "Job" WHERE "id" = ${jobId}::uuid FOR UPDATE`;
}
