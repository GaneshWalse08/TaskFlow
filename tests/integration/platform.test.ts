import { randomInt } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { startApi, type TestApi } from './harness.ts';

const DEAD_REDIS = 'redis://127.0.0.1:1';
const DEAD_POSTGRES = 'postgresql://nobody:x@127.0.0.1:1/none';

async function withApi(overrides: Parameters<typeof startApi>[0], run: (api: TestApi) => Promise<void>) {
  const api = await startApi(overrides);
  try {
    await run(api);
  } finally {
    await api.stop();
  }
}
const randomIp = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(256)}`;

describe('health', () => {
  it('is ready when both dependencies respond', () =>
    withApi({}, async (api) => {
      const res = await api.anonymous().get('/health/ready').expect(200);
      expect(res.body.data).toMatchObject({ status: 'ready', checks: { postgres: { status: 'up' }, redis: { status: 'up' } } });
    }));

  it('reports which dependency is down, and stays live', () =>
    withApi({ DATABASE_URL: DEAD_POSTGRES }, async (api) => {
      const res = await api.anonymous().get('/health/ready').expect(503);
      expect(res.body.data.checks).toMatchObject({ postgres: { status: 'down' }, redis: { status: 'up' } });
      expect(JSON.stringify(res.body)).not.toContain('127.0.0.1');
      await api.anonymous().get('/health/live').expect(200);
    }));

  it('hides internal details when a request fails unexpectedly', () =>
    withApi({ DATABASE_URL: DEAD_POSTGRES }, async (api) => {
      const res = await api.anonymous().post('/api/auth/login').send({ email: 'a@example.com', password: 'x' }).expect(500);
      expect(res.body.error).toEqual({ code: 'INTERNAL_ERROR', message: 'Something went wrong', requestId: res.headers['x-request-id'] });
      expect(api.logs.join('')).toContain(res.headers['x-request-id']);
    }));
});

describe('rate limiting', () => {
  it('shares one limit between API instances', () =>
    withApi({ RATE_LIMIT_AUTH_PER_15_MIN: 4, TRUST_PROXY_HOPS: 1 }, (a) =>
      withApi({ RATE_LIMIT_AUTH_PER_15_MIN: 4, TRUST_PROXY_HOPS: 1 }, async (b) => {
        const ip = randomIp();
        const login = (api: TestApi, from = ip) =>
          api.anonymous().post('/api/auth/login').set('X-Forwarded-For', from).send({ email: 'a@example.com', password: 'x' });
        for (const api of [a, b, a, b]) await login(api).expect(401);
        const blocked = await login(a).expect(429);
        expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
        await login(b).expect(429);
        await login(a, randomIp()).expect(401);
      })));

  it('still limits while Redis is down, and the API keeps working', () =>
    withApi({ REDIS_URL: DEAD_REDIS, RATE_LIMIT_API_PER_MINUTE: 5 }, async (api) => {
      const { client } = await api.signUp();
      await client.post('/api/jobs').send({ name: 'Offline', type: 'DEMO_TASK', payload: {} }).expect(201);
      const statuses = [];
      for (let i = 0; i < 6; i++) statuses.push((await client.get('/api/jobs')).status);
      expect(statuses).toContain(429);
    }));
});

describe('API documentation', () => {
  it('describes the API and serves the viewer', () =>
    withApi({}, async (api) => {
      const { body } = await api.anonymous().get('/api/openapi.json').expect(200);
      expect(body.paths['/api/jobs'].post.requestBody.content['application/json'].schema.properties).toHaveProperty('payload');
      await api.anonymous().get('/api/docs/').expect(200);
    }));
});
