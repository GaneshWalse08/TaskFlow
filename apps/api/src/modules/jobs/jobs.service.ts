import { isDeepStrictEqual } from 'node:util';
import type { Job, Prisma, PrismaClient, User } from '@taskflow/database';
import { FINISHED_STATUSES, statusesThatCanBecome, type JobType } from '@taskflow/shared';
import { JOB_TYPE_REGISTRY, type CreateJobInput, type ListJobsQuery, type UpdateJobInput } from '@taskflow/validation';
import type { AppContext } from '../../context.ts';
import { audit } from '../../utils/audit.ts';
import { AppError, conflict, notFound } from '../../utils/errors.ts';
import { validate } from '../../utils/validate.ts';
import { assertUsableFile, IMAGE_TYPES } from '../files/files.service.ts';

/**
 * Every query here filters by userId. A job owned by someone else looks exactly
 * like a job that does not exist.
 */
export function createJobsService({ config, prisma, queues, dispatcher, logger }: AppContext) {
  const assertSystemHasRoom = pendingJobsGuard(prisma, config.MAX_PENDING_JOBS_TOTAL);

  /**
   * Tries to enqueue now. If Redis is down the job stays CREATED and the
   * dispatcher enqueues it later, so the request still succeeds.
   */
  async function enqueue(job: Job): Promise<Job> {
    try {
      await dispatcher.dispatch([job]);
    } catch (err) {
      logger.warn({ err, jobId: job.id }, 'Job saved but not queued yet');
    }
    return prisma.job.findUniqueOrThrow({ where: { id: job.id } });
  }

  async function assertUserHasRoom(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    const pending = await tx.job.count({ where: { userId, status: { notIn: [...FINISHED_STATUSES] } } });
    if (pending >= config.MAX_PENDING_JOBS_PER_USER) {
      const message = `You already have ${pending} unfinished jobs. Cancel some or wait for them to finish.`;
      throw new AppError(429, 'PENDING_JOB_LIMIT', message);
    }
  }

  /** The database decides whether a message is valid, so failing to remove one is harmless. */
  async function dropMessage(job: Pick<Job, 'id' | 'priority' | 'dispatchVersion'>): Promise<void> {
    await queues.remove(job).catch((err: unknown) => logger.debug({ err, jobId: job.id }, 'Queue message not removed'));
  }

  async function checkPayload(userId: string, type: JobType, payload: unknown): Promise<Prisma.InputJsonObject> {
    const parsed = validate(JOB_TYPE_REGISTRY[type].payloadSchema, payload, ['payload']);
    if (typeof parsed.fileId === 'string') {
      await assertUsableFile(prisma, userId, parsed.fileId, type === 'IMAGE_RESIZE' ? IMAGE_TYPES : ['text/csv']);
    }
    // Round trip drops keys set to undefined, matching what the database returns.
    return JSON.parse(JSON.stringify(parsed)) as Prisma.InputJsonObject;
  }

  async function get(userId: string, id: string): Promise<Job> {
    const job = await prisma.job.findFirst({ where: { id, userId } });
    if (!job) throw notFound('Job');
    return job;
  }

  /**
   * Applies a change only if the job is still in an expected state. The status
   * check is part of the UPDATE, so concurrent requests cannot both succeed.
   */
  async function changeIf(
    userId: string,
    id: string,
    condition: Prisma.JobWhereInput,
    data: Prisma.JobUpdateManyMutationInput,
    action: string,
    refusal: (job: Job) => Error,
  ): Promise<Job> {
    const changed = await prisma.$transaction(async (tx) => {
      const [job] = await tx.job.updateManyAndReturn({ where: { ...condition, id, userId }, data });
      if (job) await audit(tx, { userId, action, resourceType: 'job', resourceId: id });
      return job;
    });
    if (changed) return changed;
    throw refusal(await get(userId, id));
  }

  return {
    get,

    async create(user: User, input: CreateJobInput): Promise<{ job: Job; replayed: boolean }> {
      const payload = await checkPayload(user.id, input.type, input.payload);
      const data = {
        userId: user.id,
        name: input.name,
        description: input.description,
        type: input.type,
        payload,
        priority: input.priority,
        scheduledAt: input.scheduledAt,
        maxAttempts: input.maxAttempts ?? user.defaultMaxAttempts,
        backoffType: input.backoffType ?? user.defaultBackoffType,
        backoffDelayMs: input.backoffDelayMs ?? user.defaultBackoffDelayMs,
        timeoutSeconds: input.timeoutSeconds ?? user.defaultTimeoutSeconds,
        idempotencyKey: input.idempotencyKey,
      };

      await assertSystemHasRoom();
      const { job, replayed } = await prisma.$transaction(async (tx) => {
        // One creation at a time per user, so parallel requests cannot pass the
        // limit together or use the same idempotency key twice.
        await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${user.id}::uuid FOR NO KEY UPDATE`;

        if (input.idempotencyKey) {
          const existing = await tx.job.findUnique({
            where: { userId_idempotencyKey: { userId: user.id, idempotencyKey: input.idempotencyKey } },
          });
          if (existing) {
            const sameRequest =
              existing.type === input.type &&
              existing.name === input.name &&
              existing.priority === input.priority &&
              existing.scheduledAt?.getTime() === input.scheduledAt?.getTime() &&
              isDeepStrictEqual(existing.payload, payload);
            if (!sameRequest) {
              throw conflict('IDEMPOTENCY_KEY_REUSED', 'This idempotency key was already used for a different job');
            }
            return { job: existing, replayed: true };
          }
        }

        await assertUserHasRoom(tx, user.id);

        const created = await tx.job.create({ data });
        await audit(tx, {
          userId: user.id,
          action: 'job.created',
          resourceType: 'job',
          resourceId: created.id,
          metadata: { type: created.type, priority: created.priority },
        });
        return { job: created, replayed: false };
      });
      return { job: replayed ? job : await enqueue(job), replayed };
    },

    async list(userId: string, query: ListJobsQuery) {
      const where: Prisma.JobWhereInput = {
        userId,
        status: query.status,
        type: query.type,
        priority: query.priority,
        archivedAt: query.archived ? { not: null } : null,
        // Prisma passes % and _ through to LIKE, so they are escaped to match literally.
        name: query.search
          ? { contains: query.search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' }
          : undefined,
        createdAt: { gte: query.createdFrom, lte: query.createdTo },
      };
      const [jobs, total] = await prisma.$transaction([
        prisma.job.findMany({
          where,
          // Payloads can be large; only the detail endpoint returns them.
          omit: { payload: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        prisma.job.count({ where }),
      ]);
      return { jobs, total };
    },

    /** Allowed until the job is ready to run. The edited job is queued again under a new version. */
    async update(userId: string, id: string, input: UpdateJobInput): Promise<Job> {
      const { payload, ...fields } = input;
      const before = await get(userId, id);
      const data: Prisma.JobUpdateManyMutationInput = {
        ...fields,
        ...(payload === undefined ? {} : { payload: await checkPayload(userId, before.type, payload) }),
        status: 'CREATED',
        dispatchVersion: { increment: 1 },
      };
      const updated = await changeIf(userId, id, { status: { in: ['CREATED', 'SCHEDULED'] } }, data, 'job.updated', (job) =>
        conflict('JOB_NOT_EDITABLE', `A job with status ${job.status} cannot be edited`),
      );
      await dropMessage(before);
      return enqueue(updated);
    },

    async cancel(userId: string, id: string): Promise<Job> {
      const job = await changeIf(
        userId,
        id,
        { status: { in: statusesThatCanBecome('CANCELLED') } },
        { status: 'CANCELLED' },
        'job.cancelled',
        (current) => conflict('JOB_NOT_CANCELLABLE', `A job with status ${current.status} cannot be cancelled`),
      );
      await dropMessage(job);
      return job;
    },

    /** Starts a new run with a full set of attempts. Earlier runs stay in the history. */
    async retry(userId: string, id: string): Promise<Job> {
      await assertSystemHasRoom();
      await assertUserHasRoom(prisma, userId);
      const job = await changeIf(
        userId,
        id,
        { status: { in: ['FAILED', 'TIMED_OUT'] }, archivedAt: null },
        { status: 'CREATED', queuedAt: null, scheduledAt: null, runNumber: { increment: 1 }, dispatchVersion: { increment: 1 } },
        'job.retried',
        (current) =>
          current.archivedAt
            ? conflict('JOB_ARCHIVED', 'An archived job cannot be retried')
            : conflict('JOB_NOT_RETRYABLE', `A job with status ${current.status} cannot be retried`),
      );
      return enqueue(job);
    },

    /** Hides a finished job but keeps the record, so history and analytics stay complete. */
    async archive(userId: string, id: string): Promise<void> {
      await changeIf(
        userId,
        id,
        { status: { in: [...FINISHED_STATUSES] }, archivedAt: null },
        { archivedAt: new Date() },
        'job.archived',
        (job) =>
          job.archivedAt
            ? conflict('JOB_ALREADY_ARCHIVED', 'This job is already archived')
            : conflict('JOB_NOT_FINISHED', 'Cancel the job or wait for it to finish before deleting it'),
      );
    },
  };
}

const PENDING_COUNT_TTL_MS = 2000;

/**
 * Refuses new jobs when the whole system has too many unfinished ones. The count
 * is cached briefly, so under heavy load the limit can be overshot slightly.
 */
function pendingJobsGuard(prisma: PrismaClient, limit: number): () => Promise<void> {
  let cached = { count: 0, expiresAt: 0 };
  return async () => {
    if (Date.now() >= cached.expiresAt) {
      const count = await prisma.job.count({ where: { status: { notIn: [...FINISHED_STATUSES] } } });
      cached = { count, expiresAt: Date.now() + PENDING_COUNT_TTL_MS };
    }
    if (cached.count >= limit) throw new AppError(503, 'SYSTEM_BUSY', 'Too many jobs are waiting. Try again later.');
  };
}
