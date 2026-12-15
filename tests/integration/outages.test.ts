import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { PASSWORD, startApi, startWorker, type TestApi } from './harness.ts';

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** Stands between a worker and Redis, so a test can break the connection of that worker only. */
async function breakableRedis(target: string) {
  const { hostname, port, pathname } = new URL(target);
  const sockets = new Set<Socket>();
  let broken = false;
  const server = createServer((client) => {
    if (broken) return void client.destroy();
    const redis = connect(Number(port), hostname);
    for (const [from, to] of [[client, redis], [redis, client]] as const) {
      sockets.add(from);
      from.on('error', () => undefined).on('close', () => to.destroy());
      from.pipe(to);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const cut = () => {
    broken = true;
    sockets.forEach((socket) => socket.destroy());
    sockets.clear();
  };
  return {
    url: `redis://127.0.0.1:${(server.address() as AddressInfo).port}${pathname}`,
    cut,
    restore: () => (broken = false),
    close: async () => {
      cut();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

async function start() {
  const api = await startApi();
  cleanups.push(() => api.stop());
  return { api, user: await api.signUp() };
}
const createJob = async ({ client }: Awaited<ReturnType<TestApi['signUp']>>, durationMs: number): Promise<string> =>
  (await client.post('/api/jobs').send({ name: 'Job', type: 'DEMO_TASK', payload: { durationMs } }).expect(201)).body.data.id;
const allCompletedOnce = (api: TestApi, ids: string[]) =>
  vi.waitFor(
    async () => {
      const jobs = await api.prisma.job.findMany({ where: { id: { in: ids } }, include: { executions: true } });
      expect(jobs.map(({ status }) => status)).toEqual(ids.map(() => 'COMPLETED'));
      for (const job of jobs) expect(job.executions.filter(({ status }) => status === 'COMPLETED')).toHaveLength(1);
    },
    { timeout: 25_000, interval: 100 },
  );

it('a worker that loses Redis in the middle of a job saves the result, reconnects and carries on', { timeout: 40_000 }, async () => {
  const { api, user } = await start();
  const redis = await breakableRedis(api.config.REDIS_URL);
  cleanups.push(() => redis.close());
  const worker = await startWorker(api, { REDIS_URL: redis.url });
  cleanups.push(() => worker.stop());

  const running = await createJob(user, 1000);
  await vi.waitFor(async () => expect((await api.prisma.job.findUniqueOrThrow({ where: { id: running } })).status).toBe('RUNNING'), 5000);
  redis.cut();
  // Accepted by the API, whose own connection still works, while the only worker is cut off.
  const waiting = await Promise.all([createJob(user, 1), createJob(user, 1)]);
  await sleep(3000);
  redis.restore();
  await allCompletedOnce(api, [running, ...waiting]);
});

it('workers finish queued jobs while no API is running, and a new API shows the results', { timeout: 40_000 }, async () => {
  const { api: first, user } = await start();
  const worker = await startWorker(first, { WORKER_STANDARD_CONCURRENCY: '2' });
  cleanups.push(() => worker.stop());
  const ids = await Promise.all(Array.from({ length: 6 }, () => createJob(user, 300)));
  first.redis.disconnect();
  await first.prisma.$disconnect();
  await sleep(1500);

  const second = await startApi({}, { queuePrefix: first.queuePrefix });
  cleanups.push(() => second.stop());
  await allCompletedOnce(second, ids);
  const client = second.anonymous();
  await client.post('/api/auth/login').send({ email: user.email, password: PASSWORD }).expect(200);
  const { body } = await client.get('/api/jobs?status=COMPLETED').expect(200);
  expect(body.meta.total).toBe(6);
});

it('two API processes accept jobs and run maintenance together without duplicating anything', { timeout: 40_000 }, async () => {
  const { api: first, user } = await start();
  const second = await startApi({}, { queuePrefix: first.queuePrefix });
  cleanups.push(() => second.stop());
  const client = second.anonymous();
  await client.post('/api/auth/login').send({ email: user.email, password: PASSWORD }).expect(200);
  const ids = await Promise.all(Array.from({ length: 10 }, (_, i) => createJob(i % 2 ? user : { ...user, client }, 20)));

  const workers = [await startWorker(first), await startWorker(second)];
  cleanups.push(() => Promise.all(workers.map((worker) => worker.stop())));
  await Promise.all([first, second].flatMap(({ dispatcher }) => [dispatcher.relay(), dispatcher.reconcile()]));
  await allCompletedOnce(first, ids);
  expect(await first.prisma.jobExecution.count({ where: { jobId: { in: ids } } })).toBe(ids.length);
});
