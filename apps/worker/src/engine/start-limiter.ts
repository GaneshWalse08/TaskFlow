import type { JobType } from '@taskflow/shared';
import type { Redis } from 'ioredis';

const WINDOW_MS = 60_000;

/** Limits how many jobs of certain types start per minute, across all workers. */
export class StartLimiter {
  readonly #redis: Redis;
  readonly #limits: Partial<Record<JobType, number>>;
  readonly #prefix: string;

  constructor(redis: Redis, limits: Partial<Record<JobType, number>>, prefix: string) {
    this.#redis = redis;
    this.#limits = limits;
    this.#prefix = prefix;
  }

  /** Returns 0 if the job may start now, otherwise how long to wait in milliseconds. */
  async waitTime(type: JobType, now = Date.now()): Promise<number> {
    const limit = this.#limits[type];
    if (limit === undefined) return 0;
    const window = Math.floor(now / WINDOW_MS);
    const key = `${this.#prefix}:starts:${type}:${window}`;
    const results = await this.#redis.multi().incr(key).pexpire(key, WINDOW_MS).exec();
    if (Number(results?.[0]?.[1]) <= limit) return 0;
    // Spread over a few seconds, so postponed jobs do not all return together.
    return (window + 1) * WINDOW_MS - now + Math.floor(Math.random() * 5000);
  }
}
