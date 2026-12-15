import type { Job, JobExecution } from '@taskflow/database';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ExecutionStore, MAX_STALLS } from '../../apps/worker/src/engine/execution-store.ts';
import { httpHandler } from '../../apps/worker/src/handlers/http.ts';
import { createHandlers } from '../../apps/worker/src/handlers/index.ts';
import { handlersWithLocalHttp, loopbackLookup, startHttpServer } from './fixtures.ts';
import { startApi, startWorker, type TestApi } from './harness.ts';

type Session = Awaited<ReturnType<TestApi['signUp']>>;

let api: TestApi;
let user: Session;
const cleanups: (() => Promise<unknown>)[] = [];

beforeAll(async () => {
  api = await startApi();
  user = await api.signUp();
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  const keys = await api.redis.keys(`${api.queuePrefix}:*`);
  if (keys.length > 0) await api.redis.del(keys);
  await api.prisma.job.deleteMany();
  await api.prisma.worker.deleteMany();
});
afterAll(() => api.stop());

async function worker(env?: Record<string, string>, options?: Parameters<typeof startWorker>[2]) {
  const runtime = await startWorker(api, env, options);
  cleanups.push(() => runtime.stop());
  return runtime;
}
async function createJob(type: string, payload: object, extra: object = {}): Promise<Job> {
  const body = { name: type, type, payload, maxAttempts: 3, backoffType: 'EXPONENTIAL', backoffDelayMs: 200, ...extra };
  return (await user.client.post('/api/jobs').send(body).expect(201)).body.data;
}
const job = (id: string) => api.prisma.job.findUniqueOrThrow({ where: { id } });
const waitForStatus = (id: string, status: string, timeout = 15_000) =>
  vi.waitFor(async () => expect((await job(id)).status).toBe(status), { timeout, interval: 50 });

type Execution = JobExecution & { artifact: { id: string; contentType: string } | null };
async function executions(id: string, session = user): Promise<Execution[]> {
  return (await session.client.get(`/api/jobs/${id}/executions`).expect(200)).body.data;
}
async function finished(type: string, payload: object, status = 'COMPLETED', extra: object = {}) {
  const { id } = await createJob(type, payload, extra);
  await waitForStatus(id, status);
  const all = await executions(id);
  return { id, all, last: all.at(-1)! };
}
const download = async (id: string): Promise<Buffer> =>
  (await user.client.get(`/api/artifacts/${id}`).responseType('blob').expect(200)).body;

describe('job handlers', () => {
  it('process every local job type and store real results', async () => {
    await worker();
    const csv = await finished('CSV_PROCESSING', { csv: 'region,total\nnorth,10\nsouth,20', summarize: ['total'] });
    expect(csv.last).toMatchObject({
      status: 'COMPLETED', attemptNumber: 1, output: { rowCount: 2, summary: { total: { sum: 30 } } },
    });
    expect(csv.last.durationMs).toBeGreaterThanOrEqual(0);
    expect(csv.last.queueWaitMs).toBeGreaterThanOrEqual(0);
    const logs = await user.client.get(`/api/executions/${csv.last.id}/logs`).expect(200);
    expect(logs.body.data.map((l: { message: string }) => l.message)).toEqual(['Processed 2 rows']);

    const pdf = await finished('PDF_REPORT', { title: 'Report', sections: [{ heading: 'One', body: 'word '.repeat(1900) }] });
    expect((await download(pdf.last.artifact!.id)).subarray(0, 5).toString()).toBe('%PDF-');
    expect((pdf.last.output as { pages: number }).pages).toBeGreaterThan(1);

    const transform = await finished('DATA_TRANSFORM', {
      records: [{ a: 2, b: 1 }, { a: 1, b: 2 }],
      operations: [{ op: 'sort', field: 'a' }, { op: 'pick', fields: ['a'] }],
    });
    expect(JSON.parse((await download(transform.last.artifact!.id)).toString())).toEqual([{ a: 1 }, { a: 2 }]);

    const png = await sharp({ create: { width: 400, height: 200, channels: 3, background: 'red' } }).png().toBuffer();
    const upload = await user.client.post('/api/files?name=red.png').set('Content-Type', 'image/png').send(png).expect(201);
    const image = await finished('IMAGE_RESIZE', { fileId: upload.body.data.id, width: 100, format: 'jpeg' });
    const resized = await sharp(await download(image.last.artifact!.id)).metadata();
    expect(resized).toMatchObject({ format: 'jpeg', width: 100, height: 50 });

    const email = await finished('EMAIL_SIMULATION', { to: 'a@example.com', subject: 'Hi', body: 'Hello' });
    expect(await api.prisma.simulatedEmail.count({ where: { idempotencyKey: `${email.id}:email` } })).toBe(1);
  });

  it('does not retry problems with the input', async () => {
    await worker();
    const bad = await finished('CSV_PROCESSING', { csv: 'a\n1', summarize: ['missing'] }, 'FAILED');
    expect(bad.all).toHaveLength(1);
    expect(bad.last).toMatchObject({
      status: 'FAILED', errorCode: 'UNKNOWN_COLUMN', errorMessage: 'Columns not found: missing',
    });
  });

  it('hides the details of unexpected errors from users but logs them', async () => {
    const broken = { execute: () => Promise.reject(new Error('connect to secret-host failed')) };
    await worker({}, { handlers: (prisma) => ({ ...createHandlers(prisma), DEMO_TASK: broken }) });
    const { last } = await finished('DEMO_TASK', {}, 'FAILED', { maxAttempts: 1 });
    expect(last).toMatchObject({ errorCode: 'UNEXPECTED_ERROR', errorMessage: 'The job failed unexpectedly' });
    const line = api.logs.find((entry) => entry.includes('secret-host'))!;
    expect(JSON.parse(line)).toMatchObject({
      service: 'worker', executionId: last.id, jobId: last.jobId, workerId: last.workerId,
    });
  });
});

describe('retries and timeouts', () => {
  it('retries with exponential backoff and keeps every attempt', async () => {
    await worker();
    const { all } = await finished('DEMO_TASK', { durationMs: 0, failAttempts: 2 });
    expect(all.map((e) => [e.attemptNumber, e.status])).toEqual([[1, 'FAILED'], [2, 'FAILED'], [3, 'COMPLETED']]);
    const gap = (i: number) => Date.parse(String(all[i + 1]!.startedAt)) - Date.parse(String(all[i]!.completedAt));
    expect(gap(0)).toBeGreaterThanOrEqual(180);
    expect(gap(1)).toBeGreaterThanOrEqual(380);
  });

  it('fails after the last attempt, and a manual retry starts a new run', async () => {
    await worker();
    const { id, all } = await finished('DEMO_TASK', { durationMs: 0, failAttempts: 3 }, 'FAILED', { backoffDelayMs: 100 });
    expect(all.map((e) => e.status)).toEqual(['FAILED', 'FAILED', 'FAILED']);

    const other = await api.signUp();
    await other.client.post(`/api/jobs/${id}/retry`).expect(404);
    await user.client.post(`/api/jobs/${id}/retry`).expect(200);
    await vi.waitFor(async () => expect((await executions(id)).filter((e) => e.runNumber === 2)).toHaveLength(3), 15_000);
    await waitForStatus(id, 'FAILED');
    expect(await executions(id)).toHaveLength(6);
  });

  it('does not retry permanent failures, or jobs that are not failed', async () => {
    await worker();
    expect((await finished('DEMO_TASK', { durationMs: 0, failPermanently: true }, 'FAILED')).all).toHaveLength(1);
    const { id } = await finished('DEMO_TASK', { durationMs: 0 });
    await user.client.post(`/api/jobs/${id}/retry`).expect(409);
  });

  it('stops a job at its timeout', async () => {
    await worker();
    const { last } = await finished('DEMO_TASK', { durationMs: 60_000 }, 'TIMED_OUT', { timeoutSeconds: 1, maxAttempts: 1 });
    expect(last).toMatchObject({ status: 'TIMED_OUT', errorCode: 'TIMEOUT' });
    expect(last.durationMs).toBeLessThan(3000);
  });

  it('cancels a job that is waiting for a retry', async () => {
    await worker();
    const { id } = await createJob('DEMO_TASK', { durationMs: 0, failAttempts: 1 }, { backoffDelayMs: 1500 });
    await waitForStatus(id, 'RETRYING');
    await user.client.post(`/api/jobs/${id}/cancel`).expect(200);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    expect((await job(id)).status).toBe('CANCELLED');
    expect(await executions(id)).toHaveLength(1);
  });
});

describe('several workers', () => {
  it('share the work, and run each job once', async () => {
    const workers = [await worker(), await worker()];
    const jobs = await Promise.all(Array.from({ length: 24 }, () => createJob('DEMO_TASK', { durationMs: 150 })));
    for (const { id } of jobs) await waitForStatus(id, 'COMPLETED');
    const all = await api.prisma.jobExecution.findMany();
    expect(all).toHaveLength(24);
    for (const { id } of workers) expect(all.filter((e) => e.workerId === id).length).toBeGreaterThan(4);
  });

  it('keep the lock of a job that runs much longer than the lock period', async () => {
    await worker({ WORKER_LOCK_MS: '1000' });
    await worker({ WORKER_LOCK_MS: '1000' });
    expect((await finished('DEMO_TASK', { durationMs: 5000 })).all).toHaveLength(1);
  });

  it('do not let normal jobs take the slots reserved for critical ones', async () => {
    await worker({ WORKER_STANDARD_CONCURRENCY: '1', WORKER_PRIORITY_CONCURRENCY: '1' });
    const slow = await createJob('DEMO_TASK', { durationMs: 3000 });
    await waitForStatus(slow.id, 'RUNNING');
    const waiting = await createJob('DEMO_TASK', { durationMs: 0 });
    await finished('DEMO_TASK', { durationMs: 0 }, 'COMPLETED', { priority: 'CRITICAL' });
    expect((await job(waiting.id)).status).toBe('QUEUED');
  });
});

describe('graceful shutdown', () => {
  it('lets the current job finish and takes no new ones', async () => {
    const runtime = await worker({ WORKER_STANDARD_CONCURRENCY: '1' });
    const current = await createJob('DEMO_TASK', { durationMs: 1000 });
    await waitForStatus(current.id, 'RUNNING');
    const next = await createJob('DEMO_TASK', { durationMs: 0 });
    await runtime.stop();
    expect((await job(current.id)).status).toBe('COMPLETED');
    expect((await job(next.id)).status).toBe('QUEUED');
    expect(await api.prisma.worker.findUniqueOrThrow({ where: { id: runtime.id } })).toMatchObject({
      status: 'OFFLINE', stoppedAt: expect.any(Date),
    });
  });

  it('hands back work it cannot finish, without using up an attempt', async () => {
    const first = await worker({ WORKER_SHUTDOWN_GRACE_MS: '200' });
    const { id } = await createJob('DEMO_TASK', { durationMs: 1500 }, { maxAttempts: 1 });
    await waitForStatus(id, 'RUNNING');
    await first.stop();
    expect((await job(id)).status).toBe('QUEUED');
    await worker();
    await waitForStatus(id, 'COMPLETED');
    expect((await executions(id)).map((e) => e.status)).toEqual(['INTERRUPTED', 'COMPLETED']);
  });
});

describe('ownership of an attempt', () => {
  async function claims(count: number) {
    const { id } = await createJob('DEMO_TASK', { durationMs: 0 });
    const { id: workerId } = await api.prisma.worker.create({
      data: { name: 'w', hostname: 'h', processId: 1, concurrency: 1 },
    });
    const store = new ExecutionStore(api.prisma, api.ctx.events, 1000);
    const results = [];
    for (let i = 0; i < count; i++) results.push(await store.claim({ jobId: id, dispatchVersion: 1 }, workerId));
    return { id, store, workerId, results };
  }
  const claimed = (result: Awaited<ReturnType<ExecutionStore['claim']>> | undefined) => {
    if (result?.kind !== 'claimed') throw new Error(`Expected a claim, got ${result?.kind}`);
    return result;
  };

  it('rejects the late result of a worker that was replaced', async () => {
    const { id, store, results } = await claims(2);
    const [late, current] = results.map(claimed);
    const file = { fileName: 'f', contentType: 'text/plain', data: Buffer.from('x') };
    expect(await store.succeed(late!, { output: { from: 'old' }, file })).toBe(false);
    expect(await store.fail(late!, { code: 'X', message: 'x', timedOut: false, final: true })).toBe(false);
    expect(await store.succeed(current!, { output: { from: 'new' } })).toBe(true);
    expect((await job(id)).status).toBe('COMPLETED');
    const all = await executions(id);
    expect(all.map((e) => e.status)).toEqual(['STALLED', 'COMPLETED']);
    expect(all.some((e) => e.artifact)).toBe(false);
  });

  it('gives up on a job that keeps killing its worker', async () => {
    const { id, results } = await claims(MAX_STALLS + 1);
    expect(results.at(-1)!.kind).toBe('abandoned');
    expect((await job(id)).status).toBe('FAILED');
  });

  it('ignores messages for finished and edited jobs', async () => {
    const { id, store, workerId, results } = await claims(1);
    await store.succeed(claimed(results[0]), { output: {} });
    expect((await store.claim({ jobId: id, dispatchVersion: 1 }, workerId)).kind).toBe('stale');
    const edited = await createJob('DEMO_TASK', {}, { scheduledAt: new Date(Date.now() + 3_600_000).toISOString() });
    await user.client.patch(`/api/jobs/${edited.id}`).send({ name: 'New' }).expect(200);
    expect((await store.claim({ jobId: edited.id, dispatchVersion: 1 }, workerId)).kind).toBe('stale');
  });

  it('restores a running job when both its worker and its queue entry are gone', async () => {
    const { id } = await claims(1);
    await api.redis.del(await api.redis.keys(`${api.queuePrefix}:*`));
    // The worker still looks alive, so it may yet finish the job.
    expect(await api.dispatcher.reconcile()).toBe(0);
    await api.prisma.worker.updateMany({ data: { lastHeartbeatAt: new Date(Date.now() - 60_000) } });
    expect(await api.dispatcher.reconcile()).toBe(1);
    await worker();
    await waitForStatus(id, 'COMPLETED');
  });
});

describe('start limits', () => {
  it('postpone jobs without using up attempts', async () => {
    await worker({ EMAIL_JOBS_PER_MINUTE: '1' });
    const mail = { to: 'a@example.com', subject: 'Hi', body: 'x' };
    const ids = [(await createJob('EMAIL_SIMULATION', mail)).id, (await createJob('EMAIL_SIMULATION', mail)).id];
    await vi.waitFor(async () => {
      expect((await api.queues.stats('jobs-standard')).counts.delayed).toBe(1);
      expect(await api.prisma.job.count({ where: { id: { in: ids }, status: 'COMPLETED' } })).toBe(1);
    }, 10_000);
    const [entry] = await api.queues.inspect('jobs-standard', 'delayed', 0, 1);
    expect(entry!.attemptsMade).toBe(0);
    expect(await executions(entry!.jobId)).toEqual([]);
  });
});

describe('HTTP jobs', () => {
  async function target(respond: Parameters<typeof startHttpServer>[0]) {
    const server = await startHttpServer(respond);
    cleanups.push(() => server.close());
    await worker({}, { handlers: handlersWithLocalHttp });
    return server;
  }

  it('store the response', async () => {
    const server = await target((_req, res) => res.setHeader('Content-Type', 'text/plain').end('hello'));
    const { last } = await finished('HTTP_REQUEST', { url: server.url });
    expect(last.output).toMatchObject({ statusCode: 200, bodyPreview: 'hello', bytesReceived: 5, truncated: false });
  });

  it('retry a GET after a server error, but never repeat a POST', async () => {
    const server = await target((_req, res) => res.writeHead(503).end());
    const get = await finished('HTTP_REQUEST', { url: server.url }, 'FAILED', { backoffDelayMs: 100 });
    expect(get.all).toHaveLength(3);
    const post = await finished('HTTP_REQUEST', { url: server.url, method: 'POST' }, 'FAILED');
    expect(post.all).toHaveLength(1);
    expect(server.requests.filter((r) => r.method === 'POST')).toEqual([{ method: 'POST', idempotencyKey: post.id }]);
  });

  it('repeat a POST when the user opted in, with the same idempotency key', async () => {
    const server = await target((_req, res) => res.writeHead(503).end());
    const payload = { url: server.url, method: 'POST', retryUnsafe: true };
    const { id } = await finished('HTTP_REQUEST', payload, 'FAILED', { backoffDelayMs: 100 });
    expect(server.requests.map((r) => r.idempotencyKey)).toEqual([id, id, id]);
  });

  it('do not repeat a POST that timed out', async () => {
    const server = await target(() => undefined);
    const { all } = await finished('HTTP_REQUEST', { url: server.url, method: 'POST' }, 'FAILED', { timeoutSeconds: 1 });
    expect(all.map((e) => e.errorCode)).toEqual(['TIMEOUT', 'OUTCOME_UNKNOWN']);
    expect(server.requests).toHaveLength(1);
  });

  it('do not follow redirects, and cut off large responses', async () => {
    const server = await target((req, res) =>
      req.method === 'GET'
        ? res.writeHead(302, { Location: 'http://127.0.0.1/' }).end()
        : res.end(Buffer.alloc(3_000_000, 'a')),
    );
    expect((await finished('HTTP_REQUEST', { url: server.url }, 'FAILED')).last.errorCode).toBe('REDIRECT_NOT_FOLLOWED');
    const large = await finished('HTTP_REQUEST', { url: server.url, method: 'POST' });
    expect(large.last.output).toMatchObject({ truncated: true });
  });

  it('refuse a public hostname that resolves to a private address', async () => {
    const server = await startHttpServer((_req, res) => res.end('internal'));
    cleanups.push(() => server.close());
    await worker({}, {
      handlers: (prisma) => ({ ...createHandlers(prisma), HTTP_REQUEST: httpHandler({ lookup: loopbackLookup }) }),
    });
    const { all } = await finished('HTTP_REQUEST', { url: server.url }, 'FAILED');
    expect(all.map((e) => e.errorCode)).toEqual(['ADDRESS_NOT_ALLOWED']);
    expect(server.requests).toHaveLength(0);
  });
});

describe('monitoring API', () => {
  it("shows live workers without revealing other users' jobs", async () => {
    const runtime = await worker({ WORKER_NAME: 'alpha' });
    const { id } = await createJob('DEMO_TASK', { durationMs: 2500 });
    await waitForStatus(id, 'RUNNING');
    const other = await api.signUp();
    const view = async (session: Session) =>
      (await session.client.get(`/api/workers/${runtime.id}`).expect(200)).body.data;
    const health = async () => (await user.client.get('/api/workers/health').expect(200)).body.data;

    expect(await view(user)).toMatchObject({ name: 'alpha', concurrency: 5, activeJobs: 1, currentJobs: [{ id }] });
    const hidden = await view(other);
    expect(hidden).toMatchObject({ activeJobs: 1, currentJobs: [] });
    expect(hidden).not.toHaveProperty('hostname');
    await api.prisma.user.update({ where: { id: other.id }, data: { role: 'ADMIN' } });
    expect(await view(other)).toHaveProperty('processId', process.pid);

    await waitForStatus(id, 'COMPLETED');
    expect(await view(user)).toMatchObject({ completedCount: 1, failedCount: 0, activeJobs: 0 });
    expect(await health()).toMatchObject({ available: 1, capacity: 5 });
    await runtime.stop();
    expect((await view(user)).status).toBe('OFFLINE');
    expect(await health()).toMatchObject({ available: 0, capacity: 0 });
  });

  it('filters execution history and keeps it private', async () => {
    const runtime = await worker();
    const ok = await finished('DEMO_TASK', { durationMs: 300 });
    const bad = await finished('CSV_PROCESSING', { csv: 'a', summarize: ['z'] }, 'FAILED');
    const ids = async (query: string, session = user) =>
      (await session.client.get(`/api/executions?${query}`).expect(200)).body.data.map((e: { jobId: string }) => e.jobId);
    expect(await ids('')).toEqual([bad.id, ok.id]);
    expect(await ids('status=FAILED')).toEqual([bad.id]);
    expect(await ids('type=DEMO_TASK')).toEqual([ok.id]);
    expect(await ids('minDurationMs=250&type=DEMO_TASK')).toEqual([ok.id]);
    expect(await ids(`workerId=${runtime.id}&jobId=${ok.id}`)).toEqual([ok.id]);

    const other = await api.signUp();
    expect(await ids('', other)).toEqual([]);
    await other.client.get(`/api/jobs/${ok.id}/executions`).expect(404);
    await other.client.get(`/api/executions/${ok.last.id}/logs`).expect(404);
  });
});
