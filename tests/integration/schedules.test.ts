import type { Job } from '@taskflow/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startApi, startWorker, type TestApi } from './harness.ts';

type Session = Awaited<ReturnType<TestApi['signUp']>>;

let api: TestApi;
let user: Session;

beforeAll(async () => {
  api = await startApi();
});
beforeEach(async () => {
  await api.prisma.jobSchedule.deleteMany();
  await api.prisma.job.deleteMany();
  user = await api.signUp();
});
afterAll(() => api.stop());

const body = { name: 'Nightly', type: 'DEMO_TASK', payload: { durationMs: 0 }, cronExpression: '*/5 * * * *', timezone: 'UTC' };

async function create(extra: object = {}, session = user) {
  const res = await session.client.post('/api/schedules').send({ ...body, ...extra }).expect(201);
  return res.body.data as { id: string; nextRunAt: string };
}
const stored = (id: string) => api.prisma.jobSchedule.findUniqueOrThrow({ where: { id } });
const jobsOf = (scheduleId: string): Promise<Job[]> => api.prisma.job.findMany({ where: { scheduleId }, orderBy: { scheduledFor: 'asc' } });
const finishJobs = () => api.prisma.job.updateMany({ data: { status: 'COMPLETED' } });
/** Runs the scheduler as if it were the moment the schedule is due. */
async function runWhenDue(id: string) {
  const at = (await stored(id)).nextRunAt!;
  return { at, created: await api.scheduler.tick(at) };
}

describe('creating and editing', () => {
  it('works out the next run in the given timezone and fills in user defaults', async () => {
    await user.client.patch('/api/auth/me').send({ timezone: 'Asia/Kolkata', defaultMaxAttempts: 7 }).expect(200);
    const res = await user.client.post('/api/schedules').send({ ...body, timezone: undefined, cronExpression: '0 9 * * *' }).expect(201);
    expect(res.body.data).toMatchObject({ timezone: 'Asia/Kolkata', maxAttempts: 7, isActive: true });
    expect(res.body.data.nextRunAt).toMatch(/T03:30:00\.000Z$/);
    expect(new Date(res.body.data.nextRunAt).getTime()).toBeGreaterThan(Date.now());
  });

  it.each([
    [{ cronExpression: '* * * *' }, 'cronExpression'],
    [{ cronExpression: '* * * * * *' }, 'cronExpression'],
    [{ cronExpression: '99 * * * *' }, 'cronExpression'],
    [{ timezone: 'Mars/Base' }, 'timezone'],
    [{ payload: { durationMs: -1 } }, 'payload.durationMs'],
  ])('rejects %j', async (change, path) => {
    const res = await user.client.post('/api/schedules').send({ ...body, ...change }).expect(400);
    expect(res.body.error.details).toEqual([expect.objectContaining({ path })]);
  });

  it('previews run times without saving anything', async () => {
    const res = await user.client.get('/api/schedules/preview').query({ cronExpression: '0 0 29 2 *', timezone: 'UTC' }).expect(200);
    expect(res.body.data.nextRuns).toHaveLength(5);
    expect(res.body.data.nextRuns[0]).toBe('2028-02-29T00:00:00.000Z');
    await user.client.get('/api/schedules/preview').query({ cronExpression: 'nope', timezone: 'UTC' }).expect(400);
    expect(await api.prisma.jobSchedule.count()).toBe(0);
  });

  it('recalculates the next run only when the timing changes', async () => {
    const { id, nextRunAt } = await create();
    const renamed = await user.client.patch(`/api/schedules/${id}`).send({ name: 'Renamed' }).expect(200);
    expect(renamed.body.data.nextRunAt).toBe(nextRunAt);
    const moved = await user.client.patch(`/api/schedules/${id}`).send({ cronExpression: '0 0 1 1 *' }).expect(200);
    expect(moved.body.data.nextRunAt).toBe('2027-01-01T00:00:00.000Z');
    await user.client.patch(`/api/schedules/${id}`).send({ type: 'PDF_REPORT' }).expect(400);
    await user.client.patch(`/api/schedules/${id}`).send({ payload: { durationMs: 'x' } }).expect(400);
  });

  it('limits schedules per user, even for parallel requests', async () => {
    const small = await startApi({ MAX_SCHEDULES_PER_USER: 2 });
    try {
      const { client } = await small.signUp();
      const results = await Promise.all(Array.from({ length: 6 }, () => client.post('/api/schedules').send(body)));
      expect(results.filter((r) => r.status === 201)).toHaveLength(2);
      expect(results.filter((r) => r.body.error?.code === 'SCHEDULE_LIMIT')).toHaveLength(4);
    } finally {
      await small.stop();
    }
  });

  it("hides other users' schedules", async () => {
    const { id } = await create();
    const other = await api.signUp();
    const path = `/api/schedules/${id}`;
    await other.client.get(path).expect(404);
    await other.client.patch(path).send({ name: 'x' }).expect(404);
    await other.client.post(`${path}/pause`).expect(404);
    await other.client.post(`${path}/resume`).expect(404);
    await other.client.delete(path).expect(404);
    expect((await other.client.get('/api/schedules').expect(200)).body.data).toEqual([]);
    expect((await other.client.get('/api/jobs').query({ scheduleId: id }).expect(200)).body.data).toEqual([]);
    await api.anonymous().get('/api/schedules').expect(401);
    expect(await stored(id)).toMatchObject({ isActive: true });
  });

  it('protects files used by a schedule', async () => {
    const file = await user.client.post('/api/files?name=a.csv').set('Content-Type', 'text/csv').send('a,b\n1,2').expect(201);
    const fileId = file.body.data.id as string;
    const { id } = await create({ type: 'CSV_PROCESSING', payload: { fileId } });
    const res = await user.client.delete(`/api/artifacts/${fileId}`).expect(409);
    expect(res.body.error.code).toBe('FILE_IN_USE');
    await user.client.delete(`/api/schedules/${id}`).expect(204);
    await user.client.delete(`/api/artifacts/${fileId}`).expect(204);
  });
});

describe('running', () => {
  it('creates nothing early, and one separate job for every run', async () => {
    const { id, nextRunAt } = await create();
    const first = new Date(nextRunAt);
    expect(await api.scheduler.tick(new Date(first.getTime() - 1))).toBe(0);

    for (let run = 0; run < 3; run++) {
      expect(await runWhenDue(id)).toEqual({ at: new Date(first.getTime() + run * 300_000), created: 1 });
      await finishJobs();
    }
    const jobs = await jobsOf(id);
    expect(jobs.map((job) => job.scheduledFor!.getTime() - first.getTime())).toEqual([0, 300_000, 600_000]);
    expect(new Set(jobs.map((job) => job.id)).size).toBe(3);
    expect(jobs[0]).toMatchObject({ userId: user.id, name: 'Nightly', type: 'DEMO_TASK', payload: { durationMs: 0 } });

    const list = await user.client.get('/api/schedules').expect(200);
    expect(list.body.data[0]).toMatchObject({ lastRunAt: jobs[2]!.scheduledFor!.toISOString(), lastJob: { id: jobs[2]!.id } });
    const history = await user.client.get('/api/jobs').query({ scheduleId: id }).expect(200);
    expect(history.body.meta.total).toBe(3);
  });

  it('creates one job when many schedulers see the same run, or it is seen again after a restart', async () => {
    const ids = await Promise.all(Array.from({ length: 10 }, async () => (await create()).id));
    const at = (await stored(ids[0]!)).nextRunAt!;
    const others = await Promise.all([startApi(), startApi()]);
    try {
      const created = await Promise.all([api, ...others, api, ...others].map(({ scheduler }) => scheduler.tick(at)));
      expect(created.reduce((sum, n) => sum + n)).toBe(10);
      for (const { scheduler } of others) expect(await scheduler.tick(at)).toBe(0);
    } finally {
      for (const other of others) await other.stop();
    }
    for (const id of ids) expect(await jobsOf(id)).toHaveLength(1);
  });

  it('never repeats a run, even if the schedule is moved back to it', async () => {
    const { id } = await create();
    const { at } = await runWhenDue(id);
    await finishJobs();
    await api.prisma.jobSchedule.update({ where: { id }, data: { nextRunAt: at } });
    expect(await api.scheduler.tick(at)).toBe(0);
    expect(await jobsOf(id)).toHaveLength(1);
    expect((await stored(id)).nextRunAt!.getTime()).toBe(at.getTime() + 300_000);
  });

  it('makes up for an outage with a single job', async () => {
    const { id, nextRunAt } = await create();
    const afterOutage = new Date(new Date(nextRunAt).getTime() + 3 * 3_600_000 + 1000);
    expect(await api.scheduler.tick(afterOutage)).toBe(1);
    expect(await api.scheduler.tick(afterOutage)).toBe(0);
    expect((await stored(id)).nextRunAt!.getTime()).toBeGreaterThan(afterOutage.getTime());
  });

  it('skips a run while the previous one is unfinished, and says so', async () => {
    const { id } = await create();
    expect((await runWhenDue(id)).created).toBe(1);
    const skipped = await runWhenDue(id);
    expect(skipped.created).toBe(0);
    expect(await stored(id)).toMatchObject({ lastSkippedAt: skipped.at, lastSkipReason: 'The previous run had not finished' });
    await finishJobs();
    expect((await runWhenDue(id)).created).toBe(1);
  });

  it('does not let a user exceed the unfinished job limit through schedules', async () => {
    const small = await startApi({ MAX_PENDING_JOBS_PER_USER: 2 });
    try {
      const { client } = await small.signUp();
      for (let i = 0; i < 4; i++) await client.post('/api/schedules').send(body).expect(201);
      const { nextRunAt } = await small.prisma.jobSchedule.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
      expect(await small.scheduler.tick(nextRunAt!)).toBe(2);
    } finally {
      await small.stop();
    }
  });

  it('keeps going when one schedule is broken, and pauses it', async () => {
    const [broken, healthy] = [await create(), await create()];
    await api.prisma.jobSchedule.update({ where: { id: broken.id }, data: { cronExpression: 'broken' } });
    expect((await runWhenDue(healthy.id)).created).toBe(1);
    expect(await jobsOf(healthy.id)).toHaveLength(1);
    expect(await stored(broken.id)).toMatchObject({ isActive: false, nextRunAt: null });
  });

  it('creates jobs while Redis is down and queues them afterwards', async () => {
    const { id } = await create();
    api.redis.disconnect();
    await vi.waitFor(() => expect(api.queues.available).toBe(false));
    expect((await runWhenDue(id)).created).toBe(1);
    expect((await jobsOf(id))[0]!.status).toBe('CREATED');
    await api.redis.connect();
    await vi.waitFor(() => expect(api.queues.available).toBe(true));
    await api.dispatcher.relay();
    expect((await jobsOf(id))[0]!.status).toBe('QUEUED');
  });

  it('runs on a real worker, with separate executions for each run', async () => {
    const { id } = await create();
    const worker = await startWorker(api);
    try {
      for (let run = 1; run <= 2; run++) {
        await runWhenDue(id);
        await vi.waitFor(async () => expect((await jobsOf(id)).filter((job) => job.status === 'COMPLETED')).toHaveLength(run), 8000);
      }
    } finally {
      await worker.stop();
    }
    const executions = await api.prisma.jobExecution.findMany({ where: { job: { scheduleId: id } } });
    expect(executions.map((execution) => execution.status)).toEqual(['COMPLETED', 'COMPLETED']);
    expect(new Set(executions.map((execution) => execution.jobId)).size).toBe(2);
  });
});

describe('pausing and deleting', () => {
  it('stops while paused, and resumes from the next run without catching up', async () => {
    const { id, nextRunAt } = await create();
    const paused = await user.client.post(`/api/schedules/${id}/pause`).expect(200);
    expect(paused.body.data).toMatchObject({ isActive: false, nextRunAt: null });
    expect(await api.scheduler.tick(new Date(new Date(nextRunAt).getTime() + 3_600_000))).toBe(0);
    await user.client.post(`/api/schedules/${id}/pause`).expect(409);

    // Editing a paused schedule must not start it.
    const edited = await user.client.patch(`/api/schedules/${id}`).send({ cronExpression: '0 0 1 1 *' }).expect(200);
    expect(edited.body.data).toMatchObject({ isActive: false, nextRunAt: null });

    const resumed = await user.client.post(`/api/schedules/${id}/resume`).expect(200);
    expect(resumed.body.data).toMatchObject({ isActive: true, nextRunAt: '2027-01-01T00:00:00.000Z' });
    await user.client.post(`/api/schedules/${id}/resume`).expect(409);
    expect(await jobsOf(id)).toHaveLength(0);
  });

  it('keeps the jobs of a deleted schedule', async () => {
    const { id } = await create();
    await runWhenDue(id);
    const [job] = await jobsOf(id);
    await user.client.delete(`/api/schedules/${id}`).expect(204);
    await user.client.get(`/api/schedules/${id}`).expect(404);
    const res = await user.client.get(`/api/jobs/${job!.id}`).expect(200);
    expect(res.body.data).toMatchObject({ scheduleId: null });
    expect(res.body.data.scheduledFor).not.toBeNull();
  });
});
