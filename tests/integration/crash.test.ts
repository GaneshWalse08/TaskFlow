import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Job } from '@taskflow/database';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { handlersWithLocalHttp, startHttpServer } from './fixtures.ts';
import { startApi, startWorker, workerEnv, type TestApi } from './harness.ts';

let api: TestApi;
let user: Awaited<ReturnType<TestApi['signUp']>>;
const cleanups: (() => unknown)[] = [];

beforeAll(async () => {
  api = await startApi();
  user = await api.signUp();
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  await api.prisma.job.deleteMany();
});
afterAll(() => api.stop());

/** Starts a separate operating system process, so it can be killed without warning. */
function spawnWorker(env: Record<string, string> = {}): ChildProcess {
  const script = fileURLToPath(new URL('./crashing-worker.ts', import.meta.url));
  const child = spawn(process.execPath, ['--import', 'tsx', script], {
    env: { ...process.env, ...workerEnv(api, env) },
    stdio: 'ignore',
  });
  cleanups.push(() => child.kill('SIGKILL'));
  return child;
}
const exited = (child: ChildProcess) =>
  vi.waitFor(() => expect(child.exitCode ?? child.signalCode).not.toBeNull(), { timeout: 20_000 });

async function createJob(type: string, payload: object, extra: object = {}): Promise<Job> {
  const body = { name: type, type, payload, maxAttempts: 1, ...extra };
  return (await user.client.post('/api/jobs').send(body).expect(201)).body.data;
}
const waitForStatus = (id: string, status: string) =>
  vi.waitFor(
    async () => expect((await api.prisma.job.findUniqueOrThrow({ where: { id } })).status).toBe(status),
    { timeout: 25_000, interval: 50 },
  );
const attempts = (jobId: string) =>
  api.prisma.jobExecution.findMany({ where: { jobId }, orderBy: { attemptNumber: 'asc' } });

async function startRescuer() {
  const runtime = await startWorker(api, {}, { handlers: handlersWithLocalHttp });
  cleanups.push(() => runtime.stop());
  return runtime;
}

it('another worker finishes the job of a worker that was killed', async () => {
  const victim = spawnWorker();
  const { id } = await createJob('DEMO_TASK', { durationMs: 3000 });
  await waitForStatus(id, 'RUNNING');
  victim.kill('SIGKILL');
  await exited(victim);

  const rescuer = await startRescuer();
  await waitForStatus(id, 'COMPLETED');
  const [first, second, ...rest] = await attempts(id);
  expect(first).toMatchObject({ status: 'STALLED', errorCode: 'WORKER_LOST' });
  expect(second).toMatchObject({ status: 'COMPLETED', workerId: rescuer.id });
  expect(first!.workerId).not.toBe(rescuer.id);
  expect(rest).toEqual([]);
}, 60_000);

it('a crash right after sending an email does not send it twice', async () => {
  const victim = spawnWorker({ CRASH_AFTER_EMAIL: '1' });
  const { id } = await createJob('EMAIL_SIMULATION', { to: 'a@example.com', subject: 'Invoice', body: 'Pay up' });
  await exited(victim);
  expect(await api.prisma.simulatedEmail.count({ where: { idempotencyKey: `${id}:email` } })).toBe(1);

  await startRescuer();
  await waitForStatus(id, 'COMPLETED');
  expect((await attempts(id)).map((e) => e.status)).toEqual(['STALLED', 'COMPLETED']);
  expect(await api.prisma.simulatedEmail.count({ where: { idempotencyKey: `${id}:email` } })).toBe(1);
}, 60_000);

it('a crash during a POST does not repeat the request', async () => {
  const server = await startHttpServer(() => undefined);
  cleanups.push(() => server.close());
  const victim = spawnWorker();
  const { id } = await createJob('HTTP_REQUEST', { url: server.url, method: 'POST' }, { maxAttempts: 5 });
  await vi.waitFor(() => expect(server.requests).toHaveLength(1), { timeout: 20_000 });
  victim.kill('SIGKILL');
  await exited(victim);

  await startRescuer();
  await waitForStatus(id, 'FAILED');
  expect((await attempts(id)).map((e) => e.errorCode)).toEqual(['WORKER_LOST', 'OUTCOME_UNKNOWN']);
  expect(server.requests).toHaveLength(1);
}, 60_000);
