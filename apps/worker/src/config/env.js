import { hostname } from 'node:os';
import { QUEUE_PREFIX } from '@taskflow/queue';
import { parseEnv } from '@taskflow/shared/node';
import { z } from 'zod';

const int = (min, max) => z.coerce.number().int().min(min).max(max);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** Raise this on a slow host, where opening a connection takes long. */
  DATABASE_CONNECT_TIMEOUT_MS: int(1000, 120_000).default(5000),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  QUEUE_PREFIX: z.string().min(1).default(QUEUE_PREFIX),
  WORKER_NAME: z.string().min(1).max(100).default(hostname()),
  /** Jobs run at once from each queue. Separate slots keep one queue from blocking the other. */
  WORKER_PRIORITY_CONCURRENCY: int(1, 100).default(2),
  WORKER_STANDARD_CONCURRENCY: int(1, 100).default(3),
  /** A crashed worker's jobs are picked up after roughly one to two lock periods. Renewed at half-time. */
  WORKER_LOCK_MS: int(1000, 600_000).default(30_000),
  WORKER_SHUTDOWN_GRACE_MS: int(0, 600_000).default(30_000),
  /** Job starts per minute across all workers, for handlers that contact other systems. */
  HTTP_JOBS_PER_MINUTE: int(1, 1_000_000).default(120),
  EMAIL_JOBS_PER_MINUTE: int(1, 1_000_000).default(600),
  MAX_STORAGE_BYTES_PER_USER: int(1, 2_000_000_000).default(52_428_800),
  /** When set, this file is touched on every heartbeat, for the container health check. */
  HEARTBEAT_FILE: z.string().min(1).optional(),
});

export function loadWorkerConfig(env) {
  return parseEnv(envSchema, env);
}
