import { isDeepStrictEqual } from 'node:util';
import { Prisma, type Job, type User } from '@taskflow/database';
import { FINISHED_STATUSES, statusesThatCanBecome, type JobType } from '@taskflow/shared';
import { JOB_TYPE_REGISTRY, type CreateJobInput, type ListJobsQuery, type UpdateJobInput } from '@taskflow/validation';
import type { AppContext } from '../../context.ts';
import { audit } from '../../utils/audit.ts';
import { conflict, notFound } from '../../utils/errors.ts';
import { validate } from '../../utils/validate.ts';
import { assertUsableFile, IMAGE_TYPES } from '../files/files.service.ts';

/**
 * Every query here filters by userId. A job owned by someone else looks exactly
 * like a job that does not exist.
 */
export function createJobsService({ prisma }: AppContext) {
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

      try {
        const job = await prisma.$transaction(async (tx) => {
          const created = await tx.job.create({ data });
          await audit(tx, {
            userId: user.id,
            action: 'job.created',
            resourceType: 'job',
            resourceId: created.id,
            metadata: { type: created.type, priority: created.priority },
          });
          return created;
        });
        return { job, replayed: false };
      } catch (err) {
        const duplicateKey = err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
        if (!duplicateKey || !input.idempotencyKey) throw err;
      }

      // The client repeated a request, probably because it never saw the response.
      const existing = await prisma.job.findUniqueOrThrow({
        where: { userId_idempotencyKey: { userId: user.id, idempotencyKey: input.idempotencyKey } },
      });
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

    /** Allowed only before the job is handed to the queue. */
    async update(userId: string, id: string, input: UpdateJobInput): Promise<Job> {
      const { payload, ...fields } = input;
      const data: Prisma.JobUpdateManyMutationInput = { ...fields };
      if (payload !== undefined) data.payload = await checkPayload(userId, (await get(userId, id)).type, payload);
      return changeIf(userId, id, { status: 'CREATED' }, data, 'job.updated', (job) =>
        conflict('JOB_NOT_EDITABLE', `A job with status ${job.status} cannot be edited`),
      );
    },

    cancel(userId: string, id: string): Promise<Job> {
      return changeIf(
        userId,
        id,
        { status: { in: statusesThatCanBecome('CANCELLED') } },
        { status: 'CANCELLED' },
        'job.cancelled',
        (job) => conflict('JOB_NOT_CANCELLABLE', `A job with status ${job.status} cannot be cancelled`),
      );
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
