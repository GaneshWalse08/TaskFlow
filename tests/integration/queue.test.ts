import type { Job } from '@taskflow/database';
import { QUEUE_NAMES, type QueueMessage, type QueueName } from '@taskflow/queue';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { startApi, type TestApi } from './harness.ts';

type Session = Awaited<ReturnType<TestApi['signUp']>>;

let api: TestApi;
let user: Session;
const cleanups: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  api = await startApi();
  user = await api.signUp();
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  const keys = await api.redis.keys(`${api.queuePrefix}:*`);
  if (keys.length > 0) await api.redis.del(keys);
  await api.prisma.job.deleteMany();
});
afterAll(() => api.stop());

const inFuture = (ms: number) => new Date(Date.now() + ms).toISOString();

async function createJob(extra: object = {}, session = user): Promise<Job> {
  const res = await session.client.post('/api/jobs').send({ name: 'Job', type: 'DEMO_TASK', payload: {}, ...extra }).expect(201);
  return res.body.data;
}
const stored = (id: string) => api.prisma.job.findUniqueOrThrow({ where: { id } });
const total = async () => {
  const stats = await Promise.all(QUEUE_NAMES.map((name) => api.queues.stats(name)));
  return stats.reduce((sum, { counts }) => sum + counts.waiting + counts.delayed, 0);
};

/** A plain BullMQ worker that records what it receives, in order. */
function consume(name: QueueName, prefix = api.queuePrefix) {
  const received: { message: QueueMessage; at: number }[] = [];
  const connection = new Redis(api.config.REDIS_URL, { maxRetriesPerRequest: null });
  const worker = new Worker<QueueMessage>(
    name,
    async (job) => {
      received.push({ message: job.data, at: Date.now() });
    },
    { connection, prefix, concurrency: 1 },
  );
  cleanups.push(async () => {
    await worker.close();
    connection.disconnect();
  });
  return received;
}

async function disconnectRedis() {
  api.redis.disconnect();
  await vi.waitFor(() => expect(api.queues.available).toBe(false));
}
async function reconnectRedis() {
  await api.redis.connect();
  await vi.waitFor(() => expect(api.queues.available).toBe(true));
}

describe('enqueueing', () => {
  it('puts a job in Redis, without its payload, and a BullMQ worker receives it', async () => {
    const job = await createJob({ type: 'EMAIL_SIMULATION', payload: { to: 'x@example.com', subject: 'private-subject', body: 'b' } });
    expect(job.status).toBe('QUEUED');
    expect(job.queuedAt).not.toBeNull();

    const keys = await api.redis.keys(`${api.queuePrefix}:*${job.id}*`);
    expect(keys).toHaveLength(1);
    expect(JSON.stringify(await api.redis.hgetall(keys[0]!))).not.toContain('private-subject');

    const received = consume('jobs-standard');
    await vi.waitFor(() => expect(received).toHaveLength(1), 5000);
    expect(received[0]!.message).toEqual({ jobId: job.id, dispatchVersion: 1, traceId: job.traceId });
  });

  it('delivers higher priorities first within each queue', async () => {
    for (const priority of ['LOW', 'HIGH', 'NORMAL', 'CRITICAL', 'LOW', 'NORMAL', 'HIGH', 'CRITICAL']) {
      await createJob({ priority, name: priority });
    }
    const order = async (queue: QueueName) => {
      const received = consume(queue);
      await vi.waitFor(() => expect(received).toHaveLength(4), 5000);
      return Promise.all(received.map(async ({ message }) => (await stored(message.jobId)).priority));
    };
    expect(await order('jobs-priority')).toEqual(['CRITICAL', 'CRITICAL', 'HIGH', 'HIGH']);
    expect(await order('jobs-standard')).toEqual(['NORMAL', 'NORMAL', 'LOW', 'LOW']);
  });

  it('holds a delayed job until it is due', async () => {
    const received = consume('jobs-standard');
    const job = await createJob({ scheduledAt: inFuture(2000) });
    expect(job.status).toBe('SCHEDULED');
    await api.dispatcher.relay();
    expect((await stored(job.id)).status).toBe('SCHEDULED');
    expect(received).toHaveLength(0);

    await vi.waitFor(() => expect(received).toHaveLength(1), 8000);
    expect(received[0]!.at).toBeGreaterThanOrEqual(new Date(job.scheduledAt!).getTime());
    await api.dispatcher.relay();
    expect(await stored(job.id)).toMatchObject({ status: 'QUEUED', queuedAt: new Date(job.scheduledAt!) });
  });
});

describe('recovery', () => {
  it('accepts jobs while Redis is down and queues each exactly once afterwards', async () => {
    await disconnectRedis();
    const jobs = [await createJob(), await createJob({ scheduledAt: inFuture(3_600_000) })];
    expect(jobs.map((job) => job.status)).toEqual(['CREATED', 'CREATED']);
    const stats = await user.client.get('/api/queues').expect(503);
    expect(stats.body.error.code).toBe('QUEUE_UNAVAILABLE');

    await reconnectRedis();
    // Several API instances may recover at the same moment.
    await Promise.all([api.dispatcher.relay(), api.dispatcher.relay(), api.dispatcher.relay()]);
    expect((await stored(jobs[0]!.id)).status).toBe('QUEUED');
    expect((await stored(jobs[1]!.id)).status).toBe('SCHEDULED');
    expect(await total()).toBe(2);
  });

  it('restores jobs that Redis has lost, and only those', async () => {
    const lost = [await createJob(), await createJob({ scheduledAt: inFuture(3_600_000) })];
    await api.redis.del(await api.redis.keys(`${api.queuePrefix}:*`));
    await createJob();
    expect(await total()).toBe(1);
    expect(await api.dispatcher.reconcile()).toBe(lost.length);
    expect(await total()).toBe(3);
    expect(await api.dispatcher.reconcile()).toBe(0);
  });

  it('processes a backlog larger than one batch', async () => {
    await api.prisma.job.createMany({
      data: Array.from({ length: 1201 }, (_, i) => ({
        userId: user.id, name: `Bulk ${i}`, type: 'DEMO_TASK' as const, payload: {},
        maxAttempts: 1, backoffType: 'FIXED' as const, backoffDelayMs: 1000, timeoutSeconds: 10,
      })),
    });
    expect(await api.dispatcher.relay()).toBe(1201);
    expect(await total()).toBe(1201);
    expect(await api.prisma.job.count({ where: { status: 'QUEUED' } })).toBe(1201);
  });
});

describe('changes after enqueueing', () => {
  it('removes a cancelled job from the queue', async () => {
    const job = await createJob();
    await user.client.post(`/api/jobs/${job.id}/cancel`).expect(200);
    expect(await total()).toBe(0);
  });

  it('cancels while Redis is down, and recovery does not bring the job back', async () => {
    const job = await createJob();
    await disconnectRedis();
    await user.client.post(`/api/jobs/${job.id}/cancel`).expect(200);
    await reconnectRedis();
    await api.dispatcher.relay();
    await api.dispatcher.reconcile();
    expect((await stored(job.id)).status).toBe('CANCELLED');
  });

  it('replaces the queued message when a scheduled job is edited', async () => {
    const job = await createJob({ scheduledAt: inFuture(3_600_000) });
    const res = await user.client.patch(`/api/jobs/${job.id}`).send({ priority: 'CRITICAL', scheduledAt: null }).expect(200);
    expect(res.body.data).toMatchObject({ status: 'QUEUED', dispatchVersion: 2 });
    expect(await total()).toBe(1);
    const received = consume('jobs-priority');
    await vi.waitFor(() => expect(received.map((r) => r.message)).toEqual([{ jobId: job.id, dispatchVersion: 2, traceId: res.body.data.traceId }]), 5000);
  });

  it('cleans up when a job is cancelled or edited during dispatch', async () => {
    const before = { ...(await stored((await createJob({ scheduledAt: inFuture(3_600_000) })).id)), status: 'CREATED' as const };
    await user.client.patch(`/api/jobs/${before.id}`).send({ name: 'Edited' }).expect(200);
    await api.dispatcher.dispatch([before]);
    expect(await total()).toBe(1);

    const edited = await stored(before.id);
    await user.client.post(`/api/jobs/${before.id}/cancel`).expect(200);
    await api.dispatcher.dispatch([edited]);
    expect(await total()).toBe(0);
    expect((await stored(before.id)).status).toBe('CANCELLED');
  });

  it('does not overwrite the status of a job that a worker has already claimed', async () => {
    const job = await stored((await createJob()).id);
    await api.prisma.job.update({ where: { id: job.id }, data: { status: 'RUNNING' } });
    await api.dispatcher.dispatch([{ ...job, status: 'CREATED' }]);
    expect((await stored(job.id)).status).toBe('RUNNING');
  });
});

describe('limits', () => {
  it('caps unfinished jobs per user, even for parallel requests', async () => {
    const small = await startApi({ MAX_PENDING_JOBS_PER_USER: 3 });
    try {
      const [busy, other] = [await small.signUp(), await small.signUp()];
      const body = { name: 'Job', type: 'DEMO_TASK', payload: {} };
      const results = await Promise.all(Array.from({ length: 15 }, () => busy.client.post('/api/jobs').send(body)));
      expect(results.filter((r) => r.status === 201)).toHaveLength(3);
      expect(results.filter((r) => r.status === 429 && r.body.error.code === 'PENDING_JOB_LIMIT')).toHaveLength(12);
      await createJob({}, other);

      const accepted = results.find((r) => r.status === 201)!;
      await busy.client.post(`/api/jobs/${accepted.body.data.id}/cancel`).expect(200);
      await createJob({}, busy);
    } finally {
      await small.stop();
    }
  });

  it('refuses new jobs when the whole system is full', async () => {
    await createJob();
    const full = await startApi({ MAX_PENDING_JOBS_TOTAL: 1 });
    try {
      const { client } = await full.signUp();
      const res = await client.post('/api/jobs').send({ name: 'Job', type: 'DEMO_TASK', payload: {} }).expect(503);
      expect(res.body.error.code).toBe('SYSTEM_BUSY');
    } finally {
      await full.stop();
    }
  });
});

describe('queue inspection', () => {
  it('reports real counts', async () => {
    await createJob({ priority: 'LOW' });
    await createJob({ priority: 'NORMAL' });
    await createJob({ priority: 'LOW' });
    await createJob({ priority: 'CRITICAL', scheduledAt: inFuture(3_600_000) });
    const res = await user.client.get('/api/queues').expect(200);
    expect(res.body.data).toEqual([
      expect.objectContaining({ name: 'jobs-priority', counts: { waiting: 0, active: 0, delayed: 1, failed: 0, completed: 0 } }),
      expect.objectContaining({
        name: 'jobs-standard',
        counts: { waiting: 3, active: 0, delayed: 0, failed: 0, completed: 0 },
        waitingByPriority: { NORMAL: 1, LOW: 2 },
      }),
    ]);
    await user.client.get('/api/queues/jobs-standard/stats').expect(200);
    await user.client.get('/api/queues/unknown/stats').expect(404);
  });

  it('lets only administrators list entries', async () => {
    const job = await createJob();
    const path = '/api/queues/jobs-standard/jobs';
    await api.anonymous().get(path).expect(401);
    await user.client.get(path).expect(403);

    const admin = await api.signUp();
    await api.prisma.user.update({ where: { id: admin.id }, data: { role: 'ADMIN' } });
    const res = await admin.client.get(path).expect(200);
    expect(res.body.data).toEqual([expect.objectContaining({ jobId: job.id, type: 'DEMO_TASK', attemptsMade: 0 })]);
    expect((await admin.client.get(`${path}?page=2`).expect(200)).body.data).toEqual([]);
    await admin.client.get(`${path}?state=nope`).expect(400);
  });
});
