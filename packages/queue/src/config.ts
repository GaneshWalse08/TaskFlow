import type { Job } from '@taskflow/database';
import type { BackoffType, JobPriority } from '@taskflow/shared';
import type { JobsOptions } from 'bullmq';

/** Prefix for every BullMQ key in Redis. Producers and workers must use the same one. */
export const QUEUE_PREFIX = 'taskflow:queue';

export const QUEUE_NAMES = ['jobs-priority', 'jobs-standard'] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

/**
 * Where each priority goes. `rank` is the BullMQ priority, where 1 runs first.
 *
 * Order is strict inside one queue and undefined between queues. Isolation
 * between the two comes from workers reserving separate slots for each. Every
 * job gets a rank, because BullMQ runs jobs without one ahead of all others.
 */
export const PRIORITY_ROUTES: Readonly<Record<JobPriority, { queue: QueueName; rank: number }>> = {
  CRITICAL: { queue: 'jobs-priority', rank: 1 },
  HIGH: { queue: 'jobs-priority', rank: 2 },
  NORMAL: { queue: 'jobs-standard', rank: 1 },
  LOW: { queue: 'jobs-standard', rank: 2 },
};

/** What a queue message contains. Everything else is loaded from PostgreSQL. */
export interface QueueMessage {
  jobId: string;
  /**
   * Must equal the job's current dispatchVersion when a worker claims it. Editing
   * a job raises the version, which turns any older message into a no-op.
   */
  dispatchVersion: number;
  /** Lets worker logs be matched with the API request that queued the job. */
  traceId: string | null;
}

export type QueueableJob = Pick<
  Job,
  'id' | 'type' | 'priority' | 'scheduledAt' | 'maxAttempts' | 'backoffType' | 'backoffDelayMs' | 'dispatchVersion' | 'traceId'
>;

const BACKOFF: Record<BackoffType, string> = { FIXED: 'fixed', EXPONENTIAL: 'exponential' };

/** Fixed for a given job and version, so adding the same job twice has no effect. */
export function queueMessageId(job: Pick<Job, 'id' | 'dispatchVersion'>): string {
  return `${job.id}-v${job.dispatchVersion}`;
}

export function toQueueEntry(job: QueueableJob, now = Date.now()) {
  const { queue, rank } = PRIORITY_ROUTES[job.priority];
  const data: QueueMessage = { jobId: job.id, dispatchVersion: job.dispatchVersion, traceId: job.traceId };
  const opts: JobsOptions = {
    jobId: queueMessageId(job),
    priority: rank,
    delay: job.scheduledAt ? Math.max(0, job.scheduledAt.getTime() - now) : 0,
    attempts: job.maxAttempts,
    backoff: { type: BACKOFF[job.backoffType], delay: job.backoffDelayMs },
    // History lives in PostgreSQL. Redis keeps only a recent sample for inspection.
    removeOnComplete: { count: 1000, age: 24 * 3600 },
    removeOnFail: { count: 1000, age: 7 * 24 * 3600 },
  };
  return { queue, name: job.type, data, opts };
}
