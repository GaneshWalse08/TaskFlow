import { createPrismaClient, ErrorRecorder } from '@taskflow/database';
import { createLogger } from '@taskflow/shared/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startApi, startWorker, type TestApi } from './harness.ts';

let api: TestApi;
let user: Awaited<ReturnType<TestApi['signUp']>>;

beforeAll(async () => {
  api = await startApi();
});
beforeEach(async () => {
  await api.prisma.errorReport.deleteMany();
  user = await api.signUp();
});
afterAll(() => api.stop());

type Line = Record<string, unknown>;
const logLines = (): Line[] => api.logs.map((line) => JSON.parse(line) as Line);
const waitForStatus = (id: string, status: string) =>
  vi.waitFor(async () => expect((await api.prisma.job.findUniqueOrThrow({ where: { id } })).status).toBe(status), { timeout: 15_000, interval: 50 });

describe('tracing', () => {
  it('finds a job in the logs of the API and the worker with one ID', async () => {
    const worker = await startWorker(api);
    const created = await user.client.post('/api/jobs').send({ name: 'Traced', type: 'DEMO_TASK', payload: { failAttempts: 9, durationMs: 1 }, maxAttempts: 1 }).expect(201);
    const { id, traceId } = created.body.data;
    expect(traceId).toBe(created.headers['x-request-id']);
    await waitForStatus(id, 'FAILED');

    const lines = logLines().filter((line) => line.traceId === traceId);
    expect(new Set(lines.map((line) => line.service))).toEqual(new Set(['api', 'worker']));
    expect(lines.find((line) => line.msg === 'Job accepted')).toMatchObject({ jobId: id });
    const [execution] = (await user.client.get(`/api/jobs/${id}/executions`).expect(200)).body.data;
    expect(lines.find((line) => line.msg === 'Execution started')).toMatchObject({
      service: 'worker', jobId: id, executionId: execution.id, workerId: worker.id, attempt: 1, level: 'info', time: expect.any(String),
    });

    // Running it again is a new request, so the second run has its own trace.
    const retried = await user.client.post(`/api/jobs/${id}/retry`).expect(200);
    expect(retried.body.data.traceId).toBe(retried.headers['x-request-id']);
    await vi.waitFor(() =>
      expect(logLines().some((line) => line.traceId === retried.headers['x-request-id'] && line.msg === 'Execution started')).toBe(true), { timeout: 10_000 });
    await worker.stop();
  });

  it('writes each field once per line', async () => {
    await user.client.get('/api/jobs').expect(200);
    for (const line of api.logs) expect(line.split('"traceId":').length, line).toBeLessThanOrEqual(2);
  });
});

describe('error reports', () => {
  const admin = async () => {
    const session = await api.signUp();
    await api.prisma.user.update({ where: { id: session.id }, data: { role: 'ADMIN' } });
    return session.client;
  };
  const open = async (client: Awaited<ReturnType<typeof admin>>) => (await client.get('/api/errors').expect(200)).body.data;

  it('groups repeats across processes, and reopens a resolved error that returns', async () => {
    const recorders = [new ErrorRecorder(api.prisma), new ErrorRecorder(api.prisma)];
    const loggers = recorders.map((recorder) =>
      createLogger({ service: 'worker', destination: { write: () => undefined }, onError: recorder.record }).child({ jobId: 'j1' }));
    for (const logger of loggers) for (let i = 0; i < 3; i++) logger.error({ err: new Error(`Disk ${i} is full`) }, 'Saving');
    await Promise.all(recorders.map((recorder) => recorder.flush()));
    await Promise.all(recorders.map((recorder) => recorder.flush()));

    const client = await admin();
    const [report, ...others] = await open(client);
    expect(others).toEqual([]);
    expect(report).toMatchObject({ service: 'worker', name: 'Error', count: 6, context: { during: 'Saving', jobId: 'j1' } });
    expect(report.stack).toContain('observability.test.ts');

    await client.post(`/api/errors/${report.fingerprint}/resolve`).expect(200);
    expect(await open(client)).toEqual([]);
    expect((await client.get('/api/errors?state=resolved').expect(200)).body.meta.total).toBe(1);

    loggers[0]!.error({ err: new Error('Disk 7 is full') }, 'Saving');
    await recorders[0]!.flush();
    expect(await open(client)).toMatchObject([{ count: 7, resolvedAt: null }]);
    await Promise.all(recorders.map((recorder) => recorder.stop()));
  });

  it('keeps reports while the database is unreachable', async () => {
    const dead = createPrismaClient('postgresql://nobody:x@127.0.0.1:1/none');
    const recorder = new ErrorRecorder(dead);
    recorder.record({ service: 'api', during: 'x', err: new Error('lost?'), ids: {} });
    await recorder.flush();
    // The same recorder, once its database is back.
    const spy = vi.spyOn(dead.errorReport, 'upsert').mockImplementation(((args: never) => api.prisma.errorReport.upsert(args)) as never);
    await recorder.stop();
    expect(spy).toHaveBeenCalledOnce();
    expect(await api.prisma.errorReport.count()).toBe(1);
    await dead.$disconnect();
  });

  it('are for administrators only', async () => {
    await user.client.get('/api/errors').expect(403);
    await user.client.post(`/api/errors/${'a'.repeat(32)}/resolve`).expect(403);
    await api.anonymous().get('/api/errors').expect(401);
    const client = await admin();
    await client.post(`/api/errors/${'a'.repeat(32)}/resolve`).expect(404);
  });
});
