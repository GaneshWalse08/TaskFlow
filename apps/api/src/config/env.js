import { QUEUE_PREFIX } from '@taskflow/queue';
import { parseEnv } from '@taskflow/shared/node';
import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((value) => value === 'true');
const int = (min, max) => z.coerce.number().int().min(min).max(max);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Shown in the dashboard, so people can tell installations apart. */
  ENVIRONMENT_NAME: z.string().min(1).max(30).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_PORT: int(1, 65535).default(4000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** Most database connections this process opens. */
  DATABASE_POOL_SIZE: int(2, 100).default(10),
  /** Raise this on a slow host, where opening a connection takes long. */
  DATABASE_CONNECT_TIMEOUT_MS: int(1000, 120_000).default(5000),
  /** How often to look for due schedules. */
  SCHEDULER_INTERVAL_MS: int(100, 60_000).default(1000),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  QUEUE_PREFIX: z.string().min(1).default(QUEUE_PREFIX),
  WEB_ORIGINS: z
    .string()
    .default('')
    .transform((value) => value.split(',').map((origin) => origin.trim()).filter(Boolean)),
  TRUST_PROXY_HOPS: int(0, 5).default(0),
  JWT_SECRET: z
    .string()
    .min(32, 'Must be at least 32 characters')
    .refine((value) => !value.includes('__GENERATED__'), 'Replace the placeholder (run npm run setup)'),
  SESSION_TTL_HOURS: int(1, 720).default(8),
  COOKIE_SECURE: bool.default(true),
  BCRYPT_ROUNDS: int(4, 15).default(12),
  RATE_LIMIT_API_PER_MINUTE: int(1, 1_000_000).default(300),
  RATE_LIMIT_AUTH_PER_15_MIN: int(1, 1_000_000).default(20),
  MAX_PENDING_JOBS_PER_USER: int(1, 10_000_000).default(1000),
  MAX_PENDING_JOBS_TOTAL: int(1, 10_000_000).default(50_000),
  MAX_SCHEDULES_PER_USER: int(1, 10_000).default(100),
  MAX_FILE_BYTES: int(1, 50_000_000).default(5_242_880),
  MAX_STORAGE_BYTES_PER_USER: int(1, 2_000_000_000).default(52_428_800),
});

export function loadConfig(env) {
  return parseEnv(envSchema, env);
}
