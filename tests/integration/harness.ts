import { randomUUID } from 'node:crypto';
import { createPrismaClient } from '@taskflow/database';
import { Dispatcher, EventPublisher, JobQueues, Scheduler } from '@taskflow/queue';
import { createLogger } from '@taskflow/shared/node';
import request from 'supertest';
import { loadWorkerConfig } from '../../apps/worker/src/config/env.ts';
import { WorkerRuntime } from '../../apps/worker/src/runtime.ts';
import { createApp } from '../../apps/api/src/app.ts';
import { loadConfig, type ApiConfig } from '../../apps/api/src/config/env.ts';
import type { AppContext } from '../../apps/api/src/context.ts';
import { createRedis } from '../../apps/api/src/config/redis.ts';
import { testUrls } from './test-env.ts';

export const PASSWORD = 'correct-horse-battery';

/** Starts an isolated API against real PostgreSQL and Redis. */
export async function startApi(overrides: Partial<ApiConfig> = {}, { queuePrefix = `test:${randomUUID()}` } = {}) {
  const { databaseUrl, redisUrl } = testUrls();
  const config: ApiConfig = {
    ...loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: databaseUrl,
      REDIS_URL: redisUrl,
      JWT_SECRET: 'integration-test-secret-'.repeat(2),
      COOKIE_SECURE: 'false',
      BCRYPT_ROUNDS: '4',
      RATE_LIMIT_API_PER_MINUTE: '100000',
      RATE_LIMIT_AUTH_PER_15_MIN: '100000',
      WEB_ORIGINS: 'http://allowed.test',
    }),
    QUEUE_PREFIX: queuePrefix,
    ...overrides,
  };
  const logs: string[] = [];
  const logger = createLogger({ service: 'api', level: 'info', destination: { write: (line) => void logs.push(line) } });
  const prisma = createPrismaClient(config.DATABASE_URL);
  const redis = createRedis(config.REDIS_URL, logger);
  if (!overrides.REDIS_URL) await redis.ping().catch(() => new Promise((resolve) => redis.once('ready', resolve)));
  const queues = new JobQueues(redis, { prefix: queuePrefix });
  // Not started: tests call relay() and reconcile() themselves, to control timing.
  const events = new EventPublisher(redis, logger, { prefix: queuePrefix });
  const dispatcher = new Dispatcher({ prisma, queues, events, logger }, { relayAfterMs: 0 });
  // Also not started. Tests call tick() with the time they want.
  const scheduler = new Scheduler(
    { prisma, dispatcher, events, logger },
    { maxPendingPerUser: config.MAX_PENDING_JOBS_PER_USER, maxPendingTotal: config.MAX_PENDING_JOBS_TOTAL },
  );
  const ctx: AppContext = { config, prisma, redis, queues, dispatcher, events, logger };
  const app = createApp(ctx);

  return {
    app,
    ctx,
    scheduler,
    config,
    prisma,
    redis,
    queues,
    dispatcher,
    queuePrefix,
    logs,
    anonymous: () => request.agent(app),
    /** Registers a new user and returns a client holding their session cookie. */
    async signUp() {
      const client = request.agent(app);
      const email = `${randomUUID()}@example.com`;
      const res = await client.post('/api/auth/register').send({ name: 'Test User', email, password: PASSWORD }).expect(201);
      return { client, email, id: res.body.data.id as string };
    },
    async stop() {
      if (redis.status === 'ready') {
        const keys = await redis.keys(`${queuePrefix}:*`);
        if (keys.length > 0) await redis.del(keys);
      }
      await prisma.$disconnect();
      redis.disconnect();
    },
  };
}

/** Environment for a worker that shares the given API's database and queues. */
export function workerEnv(api: TestApi, env: Record<string, string> = {}): Record<string, string> {
  return {
    NODE_ENV: 'test',
    DATABASE_URL: api.config.DATABASE_URL,
    REDIS_URL: api.config.REDIS_URL,
    QUEUE_PREFIX: api.queuePrefix,
    WORKER_LOCK_MS: '2000',
    ...env,
  };
}

/** Starts a worker inside the test process. */
export async function startWorker(
  api: TestApi,
  env: Record<string, string> = {},
  options: ConstructorParameters<typeof WorkerRuntime>[2] = {},
): Promise<WorkerRuntime> {
  const logger = createLogger({ service: 'worker', destination: { write: (line) => void api.logs.push(line) } });
  const worker = new WorkerRuntime(loadWorkerConfig(workerEnv(api, env)), logger, options);
  await worker.start();
  return worker;
}

export type TestApi = Awaited<ReturnType<typeof startApi>>;
