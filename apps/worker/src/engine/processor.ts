import { StorageQuotaError, type PrismaClient } from '@taskflow/database';
import type { QueueMessage } from '@taskflow/queue';
import type { JobType } from '@taskflow/shared';
import type { Logger } from '@taskflow/shared/node';
import { JOB_TYPE_REGISTRY } from '@taskflow/validation';
import { DelayedError, UnrecoverableError, type Job as QueueJob } from 'bullmq';
import { describeFailure, InterruptedError, JobTimeoutError, LockLostError, PermanentError } from './errors.ts';
import type { Claim, ExecutionStore } from './execution-store.ts';
import { SideEffects } from './side-effects.ts';
import type { StartLimiter } from './start-limiter.ts';
import type { JobContext, JobHandlers, JobResult } from './types.ts';

const INFRASTRUCTURE_RETRY_MS = 5000;
const RECORD_RETRY_DELAYS_MS = [200, 1000, 3000, 5000];
const MAX_LOG_LINES = 200;

interface ProcessorDeps {
  workerId: string;
  prisma: PrismaClient;
  store: ExecutionStore;
  limiter: StartLimiter;
  handlers: JobHandlers;
  logger: Logger;
  onActivity: () => void;
}

type Outcome = { ok: true; result: JobResult } | { ok: false; error: unknown };

/**
 * Runs one queue message from claim to recorded result.
 *
 * PostgreSQL is always updated before BullMQ. If the worker dies between the two,
 * BullMQ redelivers the message and the claim step discards it as stale.
 */
export class JobProcessor {
  readonly #deps: ProcessorDeps;
  readonly #active = new Map<string, AbortController>();

  constructor(deps: ProcessorDeps) {
    this.#deps = deps;
  }

  get activeCount(): number {
    return this.#active.size;
  }

  /** Stops everything in progress and returns it to the queue. */
  interruptAll(): void {
    for (const controller of this.#active.values()) controller.abort(new InterruptedError('Worker is shutting down'));
  }

  /** Stops attempts whose queue lock could not be renewed. */
  abandon(messageIds: string[]): void {
    for (const id of messageIds) this.#active.get(id)?.abort(new LockLostError('Lock lost'));
  }

  async process(message: QueueJob<QueueMessage>, token?: string): Promise<{ status: string }> {
    const { store, limiter, workerId, logger, onActivity } = this.#deps;
    const log = logger.child({ jobId: message.data.jobId, traceId: message.data.traceId });

    const claim = await this.#orPostpone(message, token, async () => {
      const wait = await limiter.waitTime(message.name as JobType);
      if (wait > 0) return { kind: 'limited' as const, wait };
      return store.claim(message.data, workerId);
    });
    if (claim.kind === 'limited') {
      log.info({ waitMs: claim.wait }, 'Start limit reached; job postponed');
      return postpone(message, token, claim.wait);
    }
    if (claim.kind === 'stale') {
      log.info('Ignored an out-of-date queue message');
      return { status: 'STALE' };
    }
    if (claim.kind === 'abandoned') {
      log.error('Job failed after losing its worker too many times');
      throw new UnrecoverableError('WORKER_LOST');
    }

    const controller = new AbortController();
    const messageId = message.id!;
    this.#active.set(messageId, controller);
    onActivity();
    try {
      const runLog = log.child({ executionId: claim.executionId, attempt: claim.attemptNumber });
      runLog.info({ type: claim.job.type }, 'Execution started');
      const outcome = await this.#run(claim, controller, runLog);
      return await this.#orPostpone(message, token, () => this.#record(message, token, claim, outcome, runLog));
    } finally {
      this.#active.delete(messageId);
      onActivity();
    }
  }

  async #run(claim: Claim, controller: AbortController, log: Logger): Promise<Outcome> {
    const { prisma, handlers } = this.#deps;
    const { job } = claim;
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(new JobTimeoutError(job.timeoutSeconds)), job.timeoutSeconds * 1000);
    let lines = 0;
    const ctx: JobContext = {
      jobId: job.id,
      userId: job.userId,
      runNumber: job.runNumber,
      failedAttempts: claim.failedAttempts,
      signal,
      sideEffects: new SideEffects(prisma, job.id),
      log: async (text) => {
        if (++lines > MAX_LOG_LINES) return;
        await prisma.executionLog.create({ data: { executionId: claim.executionId, message: text.slice(0, 1000) } });
      },
      loadFile: async (id) => {
        const file = await prisma.jobArtifact.findFirst({ where: { id, userId: job.userId } });
        if (!file) throw new PermanentError('FILE_NOT_FOUND', 'The input file no longer exists');
        return file;
      },
    };

    try {
      const payload = JOB_TYPE_REGISTRY[job.type].payloadSchema.safeParse(job.payload);
      if (!payload.success) throw new PermanentError('INVALID_PAYLOAD', 'The job payload is not valid for this job type');

      // The race enforces the timeout even if a handler is slow to react to the signal.
      const aborted = new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      const work = handlers[job.type].execute(payload.data, ctx);
      work.catch(() => undefined);
      return { ok: true, result: await Promise.race([work, aborted]) };
    } catch (error) {
      // Cancelled operations often throw their own error. The abort reason is the real cause.
      const cause: unknown = signal.aborted ? signal.reason : error;
      if (describeFailure(cause).code === 'UNEXPECTED_ERROR' && !(cause instanceof InterruptedError)) {
        log.error({ err: cause }, 'Handler threw an unexpected error');
      }
      return { ok: false, error: cause };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Saves the outcome, then tells BullMQ what to do by returning or throwing. */
  async #record(
    message: QueueJob<QueueMessage>,
    token: string | undefined,
    claim: Claim,
    outcome: Outcome,
    log: Logger,
  ): Promise<{ status: string }> {
    const { store } = this.#deps;
    let error: unknown;
    if (outcome.ok) {
      try {
        const saved = await withRetries(() => store.succeed(claim, outcome.result));
        log.info({ saved }, saved ? 'Execution completed' : 'Result discarded; another worker owns the job');
        return { status: saved ? 'COMPLETED' : 'STALE' };
      } catch (err) {
        if (!(err instanceof StorageQuotaError)) throw err;
        error = new PermanentError('STORAGE_QUOTA_EXCEEDED', err.message);
      }
    } else {
      error = outcome.error;
    }

    if (error instanceof LockLostError) {
      log.warn('Stopped; the queue lock was lost');
      // Succeeds only if the lock is still held after all. Otherwise BullMQ
      // redelivers the message itself. Either way the next claim closes this attempt.
      return postpone(message, token, 0);
    }
    if (error instanceof InterruptedError) {
      const released = await withRetries(() => store.release(claim));
      log.warn('Interrupted by shutdown; job returned to the queue');
      return released ? postpone(message, token, 0) : { status: 'STALE' };
    }

    const { code, message: text, permanent } = describeFailure(error);
    const final = permanent || claim.failedAttempts + 1 >= claim.job.maxAttempts;
    const failure = { code, message: text, timedOut: error instanceof JobTimeoutError, final };
    if (!(await withRetries(() => store.fail(claim, failure)))) return { status: 'STALE' };
    log.warn({ code, final }, final ? 'Execution failed; no retries left' : 'Execution failed; will retry');
    // BullMQ schedules the retry using the job's backoff settings. Only the code
    // goes to Redis, because messages can contain user data.
    throw final ? new UnrecoverableError(code) : new RetrySignal(code);
  }

  /**
   * A database or Redis outage is not the job's fault, so it must not use up an
   * attempt. The message is delayed instead of failed.
   */
  async #orPostpone<T>(message: QueueJob<QueueMessage>, token: string | undefined, step: () => Promise<T>): Promise<T> {
    try {
      return await step();
    } catch (err) {
      if (isQueueSignal(err)) throw err;
      this.#deps.logger.error({ err, jobId: message.data.jobId, traceId: message.data.traceId }, 'Could not update job state; will try again');
      return postpone(message, token, INFRASTRUCTURE_RETRY_MS);
    }
  }
}

/** Tells BullMQ to schedule the next attempt. */
class RetrySignal extends Error {
  override name = 'RetrySignal';
}

/** Errors this file throws on purpose to steer BullMQ. Anything else came from infrastructure. */
function isQueueSignal(err: unknown): boolean {
  return err instanceof DelayedError || err instanceof UnrecoverableError || err instanceof RetrySignal;
}

async function postpone(message: QueueJob<QueueMessage>, token: string | undefined, delayMs: number): Promise<never> {
  await message.moveToDelayed(Date.now() + delayMs, token);
  throw new DelayedError();
}

/** Results are expensive to lose, so a brief database outage is waited out. */
async function withRetries<T>(operation: () => Promise<T>): Promise<T> {
  for (const delay of RECORD_RETRY_DELAYS_MS) {
    try {
      return await operation();
    } catch (err) {
      if (err instanceof StorageQuotaError) throw err;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return operation();
}
