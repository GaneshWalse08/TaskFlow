import { randomUUID } from 'node:crypto';
import type { JobStatus } from '@taskflow/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApi, type TestApi } from './harness.ts';

type Session = Awaited<ReturnType<TestApi['signUp']>>;

let api: TestApi;
let alice: Session;
let bob: Session;
beforeAll(async () => {
  api = await startApi();
  alice = await api.signUp();
  bob = await api.signUp();
});
afterAll(() => api.stop());

const csvJob = (extra: object = {}) => ({
  name: 'Monthly sales',
  type: 'CSV_PROCESSING',
  payload: { csv: 'region,total\nnorth,10\nsouth,20', summarize: ['total'] },
  ...extra,
});
async function createJob(session: Session, extra: object = {}) {
  const res = await session.client.post('/api/jobs').send(csvJob(extra)).expect(201);
  return res.body.data as { id: string; status: JobStatus };
}
const setStatus = (id: string, status: JobStatus) => api.prisma.job.update({ where: { id }, data: { status } });

describe('creating jobs', () => {
  it('stores the job with its owner, initial status and audit record', async () => {
    const { id } = await createJob(alice);
    const stored = await api.prisma.job.findUniqueOrThrow({ where: { id } });
    expect(stored).toMatchObject({
      userId: alice.id, status: 'QUEUED', priority: 'NORMAL', maxAttempts: 3, backoffType: 'EXPONENTIAL', timeoutSeconds: 60,
      payload: { delimiter: ',', summarize: ['total'] },
    });
    expect(await api.prisma.auditLog.count({ where: { resourceId: id, action: 'job.created', userId: alice.id } })).toBe(1);
  });

  it("uses the user's saved defaults unless the request overrides them", async () => {
    const user = await api.signUp();
    await user.client.patch('/api/auth/me').send({ defaultMaxAttempts: 7, defaultTimeoutSeconds: 120 }).expect(200);
    expect(await createJob(user, { timeoutSeconds: 5 })).toMatchObject({ maxAttempts: 7, timeoutSeconds: 5 });
  });

  it('rejects invalid input, names the field and stores nothing', async () => {
    const before = await api.prisma.job.count({ where: { userId: alice.id } });
    const cases: [object, string][] = [
      [csvJob({ payload: {} }), 'payload.csv'],
      [csvJob({ type: 'SHELL_COMMAND' }), 'type'],
      [csvJob({ maxAttempts: 99 }), 'maxAttempts'],
      [csvJob({ scheduledAt: '2020-01-01T00:00:00Z' }), 'scheduledAt'],
      [{ name: 'x', type: 'HTTP_REQUEST', payload: { url: 'http://redis:6379/' } }, 'payload.url'],
    ];
    for (const [body, path] of cases) {
      const res = await alice.client.post('/api/jobs').send(body).expect(400);
      expect(res.body.error.details.map((d: { path: string }) => d.path)).toContain(path);
    }
    await alice.client.post('/api/jobs').send(csvJob({ userId: bob.id })).expect(400);
    await alice.client.post('/api/jobs').send(csvJob({ name: 'nul\0byte' })).expect(400);
    expect(await api.prisma.job.count({ where: { userId: alice.id } })).toBe(before);
  });

  it('creates one job when a request with an idempotency key is repeated', async () => {
    const body = csvJob({ idempotencyKey: randomUUID() });
    const results = await Promise.all([1, 2, 3, 4].map(() => alice.client.post('/api/jobs').send(body)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.body.data.id)).size).toBe(1);

    const reused = await alice.client.post('/api/jobs').send({ ...body, name: 'Different' }).expect(409);
    expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    // Keys belong to one user, so Bob can use the same value.
    await bob.client.post('/api/jobs').send(body).expect(201);
  });

  it('lists every job type with a payload schema', async () => {
    const res = await alice.client.get('/api/job-types').expect(200);
    expect(res.body.data).toHaveLength(7);
    for (const type of res.body.data) expect(type.payloadSchema.type).toBe('object');
  });
});

describe('ownership', () => {
  it("hides another user's job from every operation", async () => {
    const { id } = await createJob(alice);
    const missing = randomUUID();
    for (const target of [id, missing]) {
      await bob.client.get(`/api/jobs/${target}`).expect(404);
      await bob.client.patch(`/api/jobs/${target}`).send({ name: 'Mine now' }).expect(404);
      await bob.client.post(`/api/jobs/${target}/cancel`).expect(404);
      await bob.client.delete(`/api/jobs/${target}`).expect(404);
    }
    const list = await bob.client.get('/api/jobs?pageSize=100').expect(200);
    expect(list.body.data.map((j: { id: string }) => j.id)).not.toContain(id);
    expect(await api.prisma.job.findUniqueOrThrow({ where: { id } })).toMatchObject({ name: 'Monthly sales', status: 'QUEUED' });
  });
});

describe('listing', () => {
  it('pages, filters and searches', async () => {
    const user = await api.signUp();
    for (let i = 1; i <= 5; i++) await createJob(user, { name: `Report ${i}`, priority: i === 1 ? 'CRITICAL' : 'LOW' });
    await createJob(user, { name: '100% done' });

    const first = await user.client.get('/api/jobs?pageSize=4').expect(200);
    const second = await user.client.get('/api/jobs?pageSize=4&page=2').expect(200);
    expect(first.body.meta).toEqual({ page: 1, pageSize: 4, total: 6, totalPages: 2 });
    const ids = [...first.body.data, ...second.body.data].map((j: { id: string }) => j.id);
    expect(new Set(ids).size).toBe(6);
    expect(first.body.data[0]).not.toHaveProperty('payload');

    const names = async (qs: string) =>
      (await user.client.get(`/api/jobs?${qs}`).expect(200)).body.data.map((j: { name: string }) => j.name);
    expect(await names('priority=CRITICAL')).toEqual(['Report 1']);
    expect(await names('search=report%203')).toEqual(['Report 3']);
    expect(await names('search=%25')).toEqual(['100% done']);
    expect(await names('status=COMPLETED')).toEqual([]);
    expect(await names('createdFrom=2099-01-01T00:00:00Z')).toEqual([]);
    await user.client.get('/api/jobs?pageSize=1000').expect(400);
    await user.client.get('/api/jobs?status=NOPE').expect(400);
  });
});

describe('changing jobs', () => {
  it('edits a job only before it is ready to run', async () => {
    const { id } = await createJob(alice, { scheduledAt: new Date(Date.now() + 3_600_000).toISOString() });
    const res = await alice.client.patch(`/api/jobs/${id}`).send({ name: 'Renamed', priority: 'HIGH' }).expect(200);
    expect(res.body.data).toMatchObject({ name: 'Renamed', priority: 'HIGH', status: 'SCHEDULED' });
    await alice.client.patch(`/api/jobs/${id}`).send({ payload: { csv: 5 } }).expect(400);
    await alice.client.patch(`/api/jobs/${id}`).send({ status: 'COMPLETED' }).expect(400);
    await setStatus(id, 'QUEUED');
    await alice.client.patch(`/api/jobs/${id}`).send({ name: 'Too late' }).expect(409);
  });

  it.each(['CREATED', 'SCHEDULED', 'QUEUED', 'RETRYING'] as const)('cancels a %s job', async (status) => {
    const { id } = await createJob(alice);
    await setStatus(id, status);
    const res = await alice.client.post(`/api/jobs/${id}/cancel`).expect(200);
    expect(res.body.data.status).toBe('CANCELLED');
  });

  it.each(['RUNNING', 'COMPLETED', 'FAILED', 'TIMED_OUT', 'CANCELLED'] as const)('refuses to cancel a %s job', async (status) => {
    const { id } = await createJob(alice);
    await setStatus(id, status);
    const res = await alice.client.post(`/api/jobs/${id}/cancel`).expect(409);
    expect(res.body.error.code).toBe('JOB_NOT_CANCELLABLE');
    expect((await api.prisma.job.findUniqueOrThrow({ where: { id } })).status).toBe(status);
  });

  it('lets exactly one of several simultaneous cancels succeed', async () => {
    const { id } = await createJob(alice);
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => alice.client.post(`/api/jobs/${id}/cancel`)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await api.prisma.auditLog.count({ where: { resourceId: id, action: 'job.cancelled' } })).toBe(1);
  });

  it('archives finished jobs without deleting the record', async () => {
    const { id } = await createJob(alice);
    await alice.client.delete(`/api/jobs/${id}`).expect(409);
    await alice.client.post(`/api/jobs/${id}/cancel`).expect(200);
    await alice.client.delete(`/api/jobs/${id}`).expect(204);
    await alice.client.delete(`/api/jobs/${id}`).expect(409);

    const ids = async (qs: string) =>
      (await alice.client.get(`/api/jobs?pageSize=100${qs}`)).body.data.map((j: { id: string }) => j.id);
    expect(await ids('')).not.toContain(id);
    expect(await ids('&archived=true')).toContain(id);
  });
});

describe('files', () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('test-data')]);
  const upload = (session: Session, body: Buffer | string, type: string, name = 'input') =>
    session.client.post(`/api/files?name=${name}`).set('Content-Type', type).send(body);

  it('stores a file, returns identical bytes and uses it in a job', async () => {
    const { body } = await upload(alice, png, 'image/png', 'photo.png').expect(201);
    const fileId = body.data.id;
    expect(body.data).not.toHaveProperty('data');

    const download = await alice.client.get(`/api/artifacts/${fileId}`).responseType('blob').expect(200);
    expect(Buffer.compare(download.body, png)).toBe(0);
    expect(download.headers['content-disposition']).toContain('attachment');

    const job = { name: 'Resize', type: 'IMAGE_RESIZE', payload: { fileId, width: 100 } };
    const created = await alice.client.post('/api/jobs').send(job).expect(201);
    await alice.client.delete(`/api/artifacts/${fileId}`).expect(409);
    await alice.client.post(`/api/jobs/${created.body.data.id}/cancel`).expect(200);

    await bob.client.get(`/api/artifacts/${fileId}`).expect(404);
    await bob.client.delete(`/api/artifacts/${fileId}`).expect(404);
    const stolen = await bob.client.post('/api/jobs').send(job).expect(400);
    expect(stolen.body.error.details[0]).toMatchObject({ path: 'payload.fileId', message: 'File not found' });

    await alice.client.delete(`/api/artifacts/${fileId}`).expect(204);
  });

  it('rejects files that are disguised, unsupported, or the wrong type for the job', async () => {
    await upload(alice, '<script>alert(1)</script>', 'image/png').expect(400);
    await upload(alice, '<html></html>', 'text/html').expect(415);
    await upload(alice, 'a,b', 'text/csv', '..%2Fetc').expect(400);
    const csv = await upload(alice, 'a,b\n1,2', 'text/csv').expect(201);
    const job = { name: 'Resize', type: 'IMAGE_RESIZE', payload: { fileId: csv.body.data.id, width: 100 } };
    await alice.client.post('/api/jobs').send(job).expect(400);
  });

  it('enforces size and storage limits, including for parallel uploads', async () => {
    const small = await startApi({ MAX_FILE_BYTES: 100, MAX_STORAGE_BYTES_PER_USER: 250 });
    try {
      const user = await small.signUp();
      await upload(user, 'x'.repeat(101), 'text/csv').expect(413);
      const results = await Promise.all([1, 2, 3, 4].map(() => upload(user, 'x'.repeat(100), 'text/csv')));
      expect(results.map((r) => r.status).sort()).toEqual([201, 201, 413, 413]);
    } finally {
      await small.stop();
    }
  });
});
