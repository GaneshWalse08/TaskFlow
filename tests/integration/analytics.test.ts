import type { JobPriority, JobType, Prisma } from '@taskflow/database';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { QueueSampler } from '../../apps/api/src/monitoring/queue-sampler.ts';
import { startApi, type TestApi } from './harness.ts';

let api: TestApi;
let user: Awaited<ReturnType<TestApi['signUp']>>;

beforeAll(async () => {
  api = await startApi();
});
beforeEach(async () => {
  await api.prisma.job.deleteMany();
  await api.prisma.worker.deleteMany();
  await api.prisma.queueSnapshot.deleteMany();
  user = await api.signUp();
});
afterAll(() => api.stop());

type Attempt = Pick<Prisma.JobExecutionCreateManyJobInput, 'status' | 'durationMs' | 'queueWaitMs' | 'errorCode' | 'workerId'> & { agoMs: number };

async function jobWith(attempts: Attempt[], { userId = user.id, priority = 'NORMAL' as JobPriority, type = 'DEMO_TASK' as JobType, archived = false } = {}) {
  await api.prisma.job.create({
    data: {
      userId, priority, name: 'Job', type, payload: {}, status: attempts.at(-1)?.status === 'COMPLETED' ? 'COMPLETED' : 'FAILED',
      maxAttempts: 3, backoffType: 'FIXED', backoffDelayMs: 1000, timeoutSeconds: 10, archivedAt: archived ? new Date() : null,
      executions: {
        create: attempts.map(({ agoMs, ...attempt }, i) => ({
          ...attempt, runNumber: 1, attemptNumber: i + 1,
          startedAt: new Date(Date.now() - agoMs - (attempt.durationMs ?? 0)), completedAt: new Date(Date.now() - agoMs),
        })),
      },
    },
  });
}

it('has no invented figures for a new user', async () => {
  const overview = await user.client.get('/api/analytics/overview').expect(200);
  expect(overview.body.data.jobs.total).toBe(0);
  expect(overview.body.data.last24Hours).toEqual({ completed: 0, failed: 0, avgDurationMs: null, avgQueueWaitMs: null, successRate: null });
  const jobs = await user.client.get('/api/analytics/jobs').expect(200);
  expect(jobs.body.data).toMatchObject({ byType: [], failures: [], totals: { completed: 0, failed: 0, successRate: null } });
  await api.anonymous().get('/api/analytics/overview').expect(401);
});

it('counts attempts correctly, for this user only', async () => {
  const other = await api.signUp();
  await jobWith([{ status: 'COMPLETED', durationMs: 9999, agoMs: 1000 }], { userId: other.id });
  await jobWith([
    { status: 'FAILED', durationMs: 50, queueWaitMs: 10, errorCode: 'DEMO_FAILURE', agoMs: 3000 },
    { status: 'STALLED', durationMs: 30_000, agoMs: 2000 },
    { status: 'COMPLETED', durationMs: 100, agoMs: 1000 },
  ]);
  await jobWith([{ status: 'COMPLETED', durationMs: 300, queueWaitMs: 30, agoMs: 1000 }], { archived: true });
  await jobWith([{ status: 'TIMED_OUT', durationMs: 1000, errorCode: 'TIMEOUT', agoMs: 2 * 86_400_000 }]);

  const overview = (await user.client.get('/api/analytics/overview').expect(200)).body.data;
  expect(overview.jobs).toMatchObject({ total: 2, byStatus: { COMPLETED: 1, FAILED: 1, RUNNING: 0 } });
  expect(overview.last24Hours).toEqual({ completed: 2, failed: 1, successRate: 2 / 3, avgDurationMs: 200, avgQueueWaitMs: 20 });

  const day = (await user.client.get('/api/analytics/jobs?range=24h').expect(200)).body.data;
  expect(day.series).toHaveLength(24);
  expect(day.totals).toMatchObject({ completed: 2, failed: 1 });
  const week = (await user.client.get('/api/analytics/jobs?range=7d').expect(200)).body.data;
  expect(week.series).toHaveLength(7);
  expect(week.totals).toMatchObject({ completed: 2, failed: 2, successRate: 0.5, avgDurationMs: 200 });
  expect(week.byType).toEqual([{ type: 'DEMO_TASK', completed: 2, failed: 2, avgDurationMs: 200, p95DurationMs: 290 }]);
  expect(week.failures).toEqual([{ code: 'DEMO_FAILURE', count: 1 }, { code: 'TIMEOUT', count: 1 }]);
});

it("starts days at midnight in the user's timezone", async () => {
  await user.client.patch('/api/auth/me').send({ timezone: 'Asia/Kolkata' }).expect(200);
  const { series, timezone } = (await user.client.get('/api/analytics/jobs?range=30d').expect(200)).body.data;
  expect(timezone).toBe('Asia/Kolkata');
  expect(series).toHaveLength(30);
  for (const { at } of series) expect(at).toMatch(/T18:30:00\.000Z$/);
  // An explicit timezone wins over the saved one.
  const ny = (await user.client.get('/api/analytics/jobs?range=30d&timezone=America/New_York').expect(200)).body.data;
  const localHours = ny.series.map(({ at }: { at: string }) =>
    new Intl.DateTimeFormat('en', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }).format(new Date(at)));
  expect(new Set(localHours)).toEqual(new Set(['00']));
  await user.client.get('/api/analytics/jobs?range=1y').expect(400);
});

it('measures queue throughput across all users', async () => {
  const other = await api.signUp();
  await jobWith([{ status: 'COMPLETED', durationMs: 5, agoMs: 1000 }], { priority: 'HIGH' });
  await jobWith([{ status: 'COMPLETED', durationMs: 5, agoMs: 30 * 60_000 }], { priority: 'CRITICAL', userId: other.id });
  await jobWith([{ status: 'COMPLETED', durationMs: 5, agoMs: 2 * 3_600_000 }], { priority: 'LOW' });
  const res = await user.client.get('/api/queues').expect(200);
  expect(res.body.data.map((queue: { throughput: object }) => queue.throughput)).toEqual([
    { lastMinute: 1, lastHour: 2 },
    { lastMinute: 0, lastHour: 0 },
  ]);
});

it('lists attempts per job and searches history by job name', async () => {
  await jobWith([{ status: 'FAILED', durationMs: 1, agoMs: 2000 }, { status: 'COMPLETED', durationMs: 1, agoMs: 1000 }]);
  expect((await user.client.get('/api/jobs').expect(200)).body.data[0].attempts).toBe(2);
  expect((await user.client.get('/api/executions?search=jO').expect(200)).body.meta.total).toBe(2);
  expect((await user.client.get('/api/executions?search=%25').expect(200)).body.meta.total).toBe(0);
});

it('names the environment for signed-in users', async () => {
  const { body } = await user.client.get('/api/system').expect(200);
  expect(body.data).toEqual({ environment: expect.stringMatching(/\S/) });
  await api.anonymous().get('/api/system').expect(401);
});

it('lists jobs in any of several statuses', async () => {
  await jobWith([{ status: 'COMPLETED', agoMs: 1000 }]);
  await jobWith([{ status: 'FAILED', agoMs: 1000 }]);
  const statuses = async (query: string) =>
    (await user.client.get(`/api/jobs?status=${query}`).expect(200)).body.data.map((job: { status: string }) => job.status).sort();
  expect(await statuses('FAILED,TIMED_OUT')).toEqual(['FAILED']);
  expect(await statuses('COMPLETED,FAILED')).toEqual(['COMPLETED', 'FAILED']);
  await user.client.get('/api/jobs?status=FAILED,NOPE').expect(400);
});

const analytics = async (path: string) => (await user.client.get(`/api/analytics/${path}`).expect(200)).body.data;

it('filters by type and priority, and counts retries but not recoveries', async () => {
  await jobWith([
    { status: 'FAILED', durationMs: 10, agoMs: 4000 },
    { status: 'COMPLETED', durationMs: 20, agoMs: 3000 },
  ]);
  await jobWith([{ status: 'STALLED', durationMs: 5, agoMs: 4000 }, { status: 'COMPLETED', durationMs: 40, agoMs: 3000 }], { priority: 'HIGH' });
  await jobWith([{ status: 'COMPLETED', durationMs: 60, agoMs: 3000 }], { type: 'PDF_REPORT' });

  expect((await analytics('jobs?range=1h')).totals).toMatchObject({ completed: 3, failed: 1, retries: 1, avgDurationMs: 40 });
  expect((await analytics('jobs?type=PDF_REPORT')).totals).toMatchObject({ completed: 1, failed: 0, retries: 0, avgDurationMs: 60 });
  expect((await analytics('jobs?priority=HIGH')).totals).toMatchObject({ completed: 1, failed: 0, retries: 0, avgDurationMs: 40 });
  const none = await analytics('jobs?type=PDF_REPORT&priority=HIGH');
  expect(none).toMatchObject({ byType: [], totals: { completed: 0, successRate: null, avgDurationMs: null } });
  const hour = await analytics('jobs?range=1h');
  expect(hour.series).toHaveLength(60);
  expect(hour.series.reduce((sum: number, point: { completed: number }) => sum + point.completed, 0)).toBe(3);
  await user.client.get('/api/analytics/jobs?type=NOPE').expect(400);
});

it('reports platform throughput and waiting time without naming anyone', async () => {
  const other = await api.signUp();
  for (let i = 1; i <= 10; i++) await jobWith([{ status: 'COMPLETED', durationMs: 100, queueWaitMs: i * 10, agoMs: 1000 }], { userId: other.id });
  const result = await analytics('performance?range=1h');
  expect(result.totals).toMatchObject({ completed: 10, failed: 0, successRate: 1, perMinute: 2, avgQueueWaitMs: 55 });
  expect(result.totals.p95QueueWaitMs).toBeCloseTo(95.5);
  expect(JSON.stringify(result)).not.toContain(other.id);
});

it('samples queue depth once a minute across API processes, and leaves gaps empty', async () => {
  await user.client.post('/api/jobs').send({ name: 'Waiting', type: 'DEMO_TASK', payload: {} }).expect(201);
  const samplers = [1, 2].map(() => new QueueSampler(api.ctx));
  const now = Date.now();
  await Promise.all(samplers.map((sampler) => sampler.tick(now)));
  await samplers[0]!.tick(now);
  expect(await api.prisma.queueSnapshot.count()).toBe(2);

  const { backlog } = await analytics('performance?range=1h');
  expect(backlog).toHaveLength(60);
  const sampled = backlog.filter((point: Record<string, unknown>) => point['jobs-standard'] !== null);
  expect(sampled).toEqual([{ at: expect.any(String), 'jobs-standard': 1, 'jobs-priority': 0 }]);

  await new QueueSampler(api.ctx).tick(now + 40 * 86_400_000);
  expect(await api.prisma.queueSnapshot.count()).toBe(2);
});

it('measures worker utilization against the time each worker was alive', async () => {
  expect(await analytics('workers?range=1h')).toMatchObject({ utilization: null, workers: [] });

  const now = Date.now();
  const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000);
  // Alive for 20 minutes with 2 slots, so 40 minutes of slot time.
  const worker = { name: 'stopped', hostname: 'h', processId: 1, concurrency: 2, startedAt: minutesAgo(30), stoppedAt: minutesAgo(10), lastHeartbeatAt: minutesAgo(10) };
  const stopped = await api.prisma.worker.create({ data: worker });
  // Crashed 10 minutes ago. Its attempt was closed only just now, but it cannot have been busy after dying.
  const crashed = await api.prisma.worker.create({ data: { ...worker, name: 'crashed', concurrency: 1, stoppedAt: null } });
  const minute = 60_000;
  await jobWith([{ status: 'COMPLETED', workerId: stopped.id, durationMs: 10 * minute, agoMs: 15 * minute }]);
  await jobWith([{ status: 'STALLED', workerId: crashed.id, durationMs: 15 * minute, agoMs: 0 }]);

  for (const range of ['1h', '24h', '30d']) {
    const result = await analytics(`workers?range=${range}`);
    const byName = Object.fromEntries(result.workers.map((w: { name: string }) => [w.name, w]));
    expect(byName.stopped).toMatchObject({ completed: 1, failed: 0 });
    expect(byName.stopped.utilization, range).toBeCloseTo(0.25, 2);
    expect(byName.crashed.utilization, range).toBeCloseTo(0.25, 2);
    expect(result.utilization, range).toBeCloseTo(0.25, 2);
  }
  const { series } = await analytics('workers?range=1h');
  expect(series[0].utilization).toBeNull();
});
