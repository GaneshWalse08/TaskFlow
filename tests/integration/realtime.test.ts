import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { JobEvent, WorkerEvent } from '@taskflow/shared';
import { io, type Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { startRealtime } from '../../apps/api/src/realtime/socket-server.ts';
import { PASSWORD, startApi, startWorker, type TestApi } from './harness.ts';

let api: TestApi;
let live: Awaited<ReturnType<typeof listen>>;
const sockets: Socket[] = [];

/** Serves an API on a real port, as server.ts does. */
async function listen(target: TestApi) {
  const server = createServer(target.app);
  const realtime = startRealtime(server, target.ctx);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, stop: realtime.stop };
}

beforeAll(async () => {
  api = await startApi();
  live = await listen(api);
});
afterEach(() => sockets.splice(0).forEach((socket) => socket.disconnect()));
afterAll(async () => {
  await live.stop();
  await api.stop();
});

/** Signs in over HTTP and returns the Cookie header a browser would send. */
async function signIn(target = api) {
  const session = await target.signUp();
  const res = await session.client.post('/api/auth/login').send({ email: session.email, password: PASSWORD }).expect(200);
  return { ...session, cookie: res.headers['set-cookie']![0]!.split(';')[0]! };
}

function open(cookie?: string, { url = live.url, origin }: { url?: string; origin?: string } = {}) {
  const extraHeaders = { ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) };
  const socket = io(url, { transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders });
  sockets.push(socket);
  const jobs: JobEvent[] = [];
  const workers: WorkerEvent[] = [];
  const counts = { queues: 0 };
  socket.on('job', (event) => jobs.push(event));
  socket.on('worker', (event) => workers.push(event));
  socket.on('queues', () => counts.queues++);
  const outcome = new Promise<string>((resolve) => {
    socket.on('connect', () => resolve('connected'));
    socket.on('connect_error', (err) => resolve(err.message));
  });
  return { socket, jobs, workers, counts, outcome };
}
/** The subscription to Redis starts in the background, so early attempts may be refused. */
async function connect(cookie: string, options = {}) {
  return vi.waitFor(async () => {
    const connection = open(cookie, options);
    expect(await connection.outcome).toBe('connected');
    return connection;
  }, 5000);
}

const job = { name: 'Live', type: 'DEMO_TASK', payload: { durationMs: 0 } };

describe('connecting', () => {
  it('requires a valid session cookie', async () => {
    await connect((await signIn()).cookie);
    expect(await open().outcome).toBe('UNAUTHORIZED');
    expect(await open('taskflow_session=forged').outcome).toBe('UNAUTHORIZED');
  });

  it('refuses other websites, even with a valid cookie', async () => {
    const { cookie } = await signIn();
    expect(await open(cookie, { origin: 'http://evil.test' }).outcome).not.toBe('connected');
    expect(await open(cookie, { origin: 'http://allowed.test' }).outcome).toBe('connected');
  });

  it('refuses a token issued before a password change', async () => {
    const { client, cookie } = await signIn();
    await client.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: `${PASSWORD}-2` }).expect(200);
    expect(await open(cookie).outcome).toBe('UNAUTHORIZED');
  });

  it('closes open connections when the password changes, and only those', async () => {
    const [user, other] = [await signIn(), await signIn()];
    const [mine, theirs] = [await connect(user.cookie), await connect(other.cookie)];
    await user.client.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: `${PASSWORD}-2` }).expect(200);
    await vi.waitFor(() => expect(mine.socket.connected).toBe(false), 3000);
    expect(theirs.socket.connected).toBe(true);
  });

  it('closes the connection when the session expires', async () => {
    const { cookie } = await signIn();
    const short = await startApi({ SESSION_TTL_HOURS: 1 / 3600 }, { queuePrefix: api.queuePrefix });
    try {
      const client = await signIn(short);
      const { socket } = await connect(client.cookie);
      await vi.waitFor(() => expect(socket.connected).toBe(false), 3000);
      expect(await open(client.cookie).outcome).toBe('UNAUTHORIZED');
      expect(await open(cookie).outcome).toBe('connected');
    } finally {
      await short.prisma.$disconnect();
      short.redis.disconnect();
    }
  });
});

describe('events', () => {
  it("reports every step of a job to its owner, and nothing about it to anyone else", async () => {
    const [owner, other] = [await signIn(), await signIn()];
    const [mine, theirs] = [await connect(owner.cookie), await connect(other.cookie)];
    const worker = await startWorker(api);
    try {
      const { body } = await owner.client.post('/api/jobs').send(job).expect(201);
      await vi.waitFor(() => expect(mine.jobs.at(-1)?.status).toBe('COMPLETED'), 8000);
      const statuses = mine.jobs.map((event) => event.status);
      expect(statuses[0]).toBe('CREATED');
      expect(statuses).toContain('RUNNING');
      expect(new Set(mine.jobs.map((event) => event.jobId))).toEqual(new Set([body.data.id]));
      expect(mine.jobs[0]).toEqual({
        jobId: body.data.id, name: 'Live', type: 'DEMO_TASK', status: 'CREATED', scheduleId: null, at: expect.any(String),
      });
      // Everyone learns that the queue and the workers changed, but not whose job it was.
      await vi.waitFor(() => expect(theirs.counts.queues).toBeGreaterThan(0), 3000);
      expect(theirs.jobs).toEqual([]);
      for (const event of theirs.workers) expect(Object.keys(event).sort()).toEqual(['status', 'workerId']);
    } finally {
      await worker.stop();
    }
  });

  it('reports failures and retries', async () => {
    const owner = await signIn();
    const { jobs } = await connect(owner.cookie);
    const worker = await startWorker(api);
    try {
      const failing = { ...job, payload: { durationMs: 0, failAttempts: 5 }, maxAttempts: 2, backoffType: 'FIXED', backoffDelayMs: 100 };
      await owner.client.post('/api/jobs').send(failing).expect(201);
      await vi.waitFor(() => expect(jobs.at(-1)?.status).toBe('FAILED'), 8000);
      expect(jobs.filter((event) => event.status === 'RUNNING')).toHaveLength(2);
      expect(jobs.filter((event) => event.status === 'RETRYING')).toHaveLength(1);
    } finally {
      await worker.stop();
    }
  });

  it('reports workers starting, working and stopping', async () => {
    const owner = await signIn();
    const { workers } = await connect(owner.cookie);
    const worker = await startWorker(api);
    const mine = () => workers.filter((event) => event.workerId === worker.id).map((event) => event.status);
    try {
      await vi.waitFor(() => expect(mine()).toEqual(['IDLE']), 5000);
      await owner.client.post('/api/jobs').send({ ...job, payload: { durationMs: 2500 } }).expect(201);
      // Sooner than the regular five-second heartbeat.
      await vi.waitFor(() => expect(mine()).toEqual(['IDLE', 'PROCESSING']), 2400);
      await vi.waitFor(() => expect(mine()).toEqual(['IDLE', 'PROCESSING', 'IDLE']), 5000);
    } finally {
      await worker.stop();
    }
    await vi.waitFor(() => expect(mine().at(-1)).toBe('OFFLINE'), 3000);
  });

  it('reaches users connected to a different API process', async () => {
    const second = await startApi({}, { queuePrefix: api.queuePrefix });
    const secondLive = await listen(second);
    try {
      const owner = await signIn();
      const { jobs } = await connect(owner.cookie, { url: secondLive.url });
      await owner.client.post('/api/jobs').send({ ...job, scheduledAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(201);
      await vi.waitFor(() => expect(jobs.map((event) => event.status)).toEqual(['CREATED', 'SCHEDULED']), 3000);
    } finally {
      await secondLive.stop();
      await second.prisma.$disconnect();
      second.redis.disconnect();
    }
  });

  it('drops connections while events cannot arrive, and accepts them again afterwards', async () => {
    const owner = await signIn();
    const { socket } = await connect(owner.cookie);
    const clients = (await api.redis.client('LIST')) as string;
    const subscribers = [...clients.matchAll(/^id=(\d+) .*\bsub=1 /gm)].map((match) => match[1]!);
    expect(subscribers.length).toBeGreaterThan(0);
    for (const id of subscribers) await api.redis.client('KILL', 'ID', id);
    await vi.waitFor(() => expect(socket.connected).toBe(false), 3000);

    const { jobs } = await connect(owner.cookie);
    await owner.client.post('/api/jobs').send(job).expect(201);
    await vi.waitFor(() => expect(jobs.length).toBeGreaterThan(0), 3000);
  });
});
