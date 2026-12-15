/** Prefix for every BullMQ key in Redis. Producers and workers must use the same one. */
export const QUEUE_PREFIX = 'taskflow:queue';

export const QUEUE_NAMES = ['jobs-priority', 'jobs-standard'];

/**
 * Where each priority goes. `rank` is the BullMQ priority, where 1 runs first.
 *
 * Order is strict inside one queue and undefined between queues. Isolation
 * between the two comes from workers reserving separate slots for each. Every
 * job gets a rank, because BullMQ runs jobs without one ahead of all others.
 */
export const PRIORITY_ROUTES = {
  CRITICAL: { queue: 'jobs-priority', rank: 1 },
  HIGH: { queue: 'jobs-priority', rank: 2 },
  NORMAL: { queue: 'jobs-standard', rank: 1 },
  LOW: { queue: 'jobs-standard', rank: 2 },
};

const BACKOFF = { FIXED: 'fixed', EXPONENTIAL: 'exponential' };

/** Fixed for a given job and version, so adding the same job twice has no effect. */
export function queueMessageId(job) {
  return `${job.id}-v${job.dispatchVersion}`;
}

export function toQueueEntry(job, now = Date.now()) {
  const { queue, rank } = PRIORITY_ROUTES[job.priority];
  const data = { jobId: job.id, dispatchVersion: job.dispatchVersion, traceId: job.traceId };
  const opts = {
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
