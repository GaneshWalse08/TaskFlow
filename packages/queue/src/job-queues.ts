import { JOB_PRIORITIES, type JobPriority } from '@taskflow/shared';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  PRIORITY_ROUTES, QUEUE_NAMES, QUEUE_PREFIX, queueMessageId, toQueueEntry,
  type QueueableJob, type QueueMessage, type QueueName,
} from './config.ts';

const COMMAND_TIMEOUT_MS = 2000;

export class QueueUnavailableError extends Error {
  constructor(cause?: unknown) {
    super('The job queue is unavailable', { cause });
    this.name = 'QueueUnavailableError';
  }
}

export const QUEUE_STATES = ['waiting', 'active', 'delayed', 'failed', 'completed'] as const;
export type QueueState = (typeof QUEUE_STATES)[number];

export interface QueueStats {
  name: QueueName;
  priorities: JobPriority[];
  /** `completed` and `failed` cover only the recent jobs Redis retains. */
  counts: Record<QueueState, number>;
  waitingByPriority: Partial<Record<JobPriority, number>>;
}

/** Jobs with a priority are held in BullMQ's "prioritized" state while they wait. */
const bullStates = (state: QueueState) =>
  state === 'waiting' ? (['waiting', 'prioritized'] as const) : ([state] as const);

/**
 * All producer access to BullMQ. Every call either finishes promptly or throws
 * QueueUnavailableError; BullMQ on its own would wait for Redis indefinitely.
 */
export class JobQueues {
  readonly #redis: Redis;
  readonly #queues: Record<QueueName, Queue<QueueMessage>>;

  constructor(redis: Redis, { prefix = QUEUE_PREFIX } = {}) {
    this.#redis = redis;
    this.#queues = Object.fromEntries(
      QUEUE_NAMES.map((name) => {
        const queue = new Queue<QueueMessage>(name, { connection: redis, prefix });
        // The owner of the Redis connection already logs its errors. Without a
        // listener here, Node would treat the same error as fatal.
        queue.on('error', () => undefined);
        return [name, queue];
      }),
    ) as Record<QueueName, Queue<QueueMessage>>;
  }

  get available(): boolean {
    return this.#redis.status === 'ready';
  }

  /** Safe to repeat: a job already in the queue is left as it is. */
  add(jobs: readonly QueueableJob[]): Promise<void> {
    return this.#run(async () => {
      const entries = jobs.map((job) => toQueueEntry(job));
      await Promise.all(
        QUEUE_NAMES.map(async (name) => {
          const batch = entries.filter((entry) => entry.queue === name);
          if (batch.length > 0) await this.#queues[name].addBulk(batch);
        }),
      );
    });
  }

  /** Removes a job that has not started. A job being executed is locked and stays. */
  remove(job: Pick<QueueableJob, 'id' | 'dispatchVersion' | 'priority'>): Promise<void> {
    return this.#run(async () => {
      await this.#queues[PRIORITY_ROUTES[job.priority].queue].remove(queueMessageId(job));
    });
  }

  /**
   * Returns unfinished jobs that the queue will never deliver: either Redis has no
   * entry, or it considers the entry finished although PostgreSQL does not.
   */
  undeliverable<T extends QueueableJob>(jobs: readonly T[]): Promise<T[]> {
    return this.#run(async () => {
      if (jobs.length === 0) return [];
      const pipeline = this.#redis.pipeline();
      for (const job of jobs) {
        const key = this.#queues[PRIORITY_ROUTES[job.priority].queue].toKey(queueMessageId(job));
        pipeline.hmget(key, 'name', 'finishedOn');
      }
      const results = (await pipeline.exec()) ?? [];
      return jobs.filter((_job, i) => {
        const [err, reply] = results[i] ?? [new Error('No reply')];
        if (err) throw err;
        const [name, finishedOn] = reply as [string | null, string | null];
        return name === null || finishedOn !== null;
      });
    });
  }

  stats(name: QueueName): Promise<QueueStats> {
    return this.#run(async () => {
      const queue = this.#queues[name];
      const priorities = JOB_PRIORITIES.filter((priority) => PRIORITY_ROUTES[priority].queue === name);
      const [counts, byRank] = await Promise.all([
        queue.getJobCounts(...QUEUE_STATES.flatMap((state) => [...bullStates(state)])),
        queue.getCountsPerPriority(priorities.map((priority) => PRIORITY_ROUTES[priority].rank)),
      ]);
      return {
        name,
        priorities,
        counts: Object.fromEntries(
          QUEUE_STATES.map((state) => [state, bullStates(state).reduce((sum, s) => sum + (counts[s] ?? 0), 0)]),
        ) as Record<QueueState, number>,
        waitingByPriority: Object.fromEntries(
          priorities.map((priority) => [priority, byRank[String(PRIORITY_ROUTES[priority].rank)] ?? 0]),
        ),
      };
    });
  }

  /** Entries in one state, for administrators. Contains no payloads. */
  inspect(name: QueueName, state: QueueState, offset: number, limit: number) {
    return this.#run(async () => {
      const entries = await this.#queues[name].getJobs([...bullStates(state)], offset, offset + limit - 1, true);
      // An entry can be removed between being listed and being read.
      return entries.filter(Boolean).map((entry) => ({
        jobId: entry.data.jobId,
        dispatchVersion: entry.data.dispatchVersion,
        type: entry.name,
        attemptsMade: entry.attemptsMade,
        addedAt: new Date(entry.timestamp),
        dueAt: new Date(entry.timestamp + (entry.opts.delay ?? 0)),
      }));
    });
  }

  async #run<T>(operation: () => Promise<T>): Promise<T> {
    if (!this.available) throw new QueueUnavailableError();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Redis did not answer in time')), COMMAND_TIMEOUT_MS);
    });
    try {
      return await Promise.race([operation(), timeout]);
    } catch (err) {
      throw new QueueUnavailableError(err);
    } finally {
      clearTimeout(timer);
    }
  }
}
