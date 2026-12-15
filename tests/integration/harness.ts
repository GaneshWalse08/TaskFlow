import { randomUUID } from 'node:crypto';
import { createPrismaClient } from '@taskflow/database';
import { Dispatcher, JobQueues } from '@taskflow/queue';
import { createLogger } from '@taskflow/shared/node';
import request from 'supertest';
import { createApp } from '../../apps/api/src/app.ts';
import { loadConfig, type ApiConfig } from '../../apps/api/src/config/env.ts';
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
    ...overrides,
  };
  const logs: string[] = [];
  const logger = createLogger({ service: 'api', level: 'info', destination: { write: (line) => void logs.push(line) } });
  const prisma = createPrismaClient(config.DATABASE_URL);
  const redis = createRedis(config.REDIS_URL, logger);
  if (!overrides.REDIS_URL) await redis.ping().catch(() => new Promise((resolve) => redis.once('ready', resolve)));
  const queues = new JobQueues(redis, { prefix: queuePrefix });
  // Not started: tests call relay() and reconcile() themselves, to control timing.
  const dispatcher = new Dispatcher({ prisma, queues, logger }, { relayAfterMs: 0 });
  const app = createApp({ config, prisma, redis, queues, dispatcher, logger });

  return {
    app,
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

export type TestApi = Awaited<ReturnType<typeof startApi>>;
