import { JOB_TYPES, type JobType } from '@taskflow/shared';
import { describe, expect, it } from 'vitest';
import { createJobSchema, isStorable, JOB_TYPE_REGISTRY, publicUrlProblem, registerSchema, updateProfileSchema } from './index.ts';

const FILE_ID = '7f3c2a52-6a53-4a39-9f58-1d1f6f0f9a11';
const accepts = (type: JobType, payload: unknown) => JOB_TYPE_REGISTRY[type].payloadSchema.safeParse(payload).success;

describe('job payloads', () => {
  const valid: Record<JobType, unknown> = {
    EMAIL_SIMULATION: { to: 'a@example.com', subject: 'Hi', body: 'Hello' },
    PDF_REPORT: { title: 'Report', sections: [{ heading: 'One', body: 'Text' }] },
    IMAGE_RESIZE: { fileId: FILE_ID, width: 200 },
    CSV_PROCESSING: { csv: 'a,b\n1,2', summarize: ['a'] },
    DATA_TRANSFORM: { records: [{ a: 1 }], operations: [{ op: 'pick', fields: ['a'] }] },
    HTTP_REQUEST: { url: 'https://example.com/hook', method: 'POST', body: '{}' },
    DEMO_TASK: {},
  };

  it.each(JOB_TYPES)('%s accepts a valid payload and rejects unknown keys', (type) => {
    expect(accepts(type, valid[type])).toBe(true);
    expect(accepts(type, { ...(valid[type] as object), command: 'rm -rf /' })).toBe(false);
  });

  it.each([
    ['EMAIL_SIMULATION', { to: 'nope', subject: 'Hi', body: 'x' }],
    ['PDF_REPORT', { title: 'x', sections: [] }],
    ['IMAGE_RESIZE', { fileId: FILE_ID, width: 100_000 }],
    ['CSV_PROCESSING', {}],
    ['CSV_PROCESSING', { csv: 'a', fileId: FILE_ID }],
    ['DATA_TRANSFORM', { records: [{ a: 1 }], operations: [{ op: 'eval', code: '1' }] }],
    ['HTTP_REQUEST', { url: 'https://example.com', body: 'x' }],
    ['HTTP_REQUEST', { url: 'https://example.com', headers: { Authorization: 'Bearer x' } }],
    ['HTTP_REQUEST', { url: 'https://example.com', headers: { 'X-A': 'a\r\nX-B: b' } }],
    ['DEMO_TASK', { durationMs: -1 }],
  ] as [JobType, unknown][])('%s rejects %j', (type, payload) => {
    expect(accepts(type, payload)).toBe(false);
  });
});

describe('publicUrlProblem', () => {
  it.each([
    'http://localhost/', 'http://localhost./', 'http://127.0.0.1/', 'http://0x7f.1/', 'http://2130706433/',
    'http://[::1]/', 'http://169.254.169.254/latest/meta-data', 'http://postgres:5432/', 'http://redis/',
    'http://metadata.google.internal/', 'file:///etc/passwd', 'ftp://example.com/', 'http://user:pw@example.com/', 'nonsense',
  ])('blocks %s', (url) => expect(publicUrlProblem(url)).not.toBeNull());

  it.each(['https://example.com/path?q=1', 'http://api.example.co.uk:8080/'])('allows %s', (url) =>
    expect(publicUrlProblem(url)).toBeNull());
});

describe('createJobSchema', () => {
  const base = { name: 'Job', type: 'DEMO_TASK', payload: {} };
  it('applies defaults', () => {
    expect(createJobSchema.parse(base)).toMatchObject({ priority: 'NORMAL', scheduledAt: null });
  });
  it('rejects past, zone-less and far-future schedules', () => {
    for (const scheduledAt of ['2020-01-01T00:00:00Z', '2099-01-01T00:00:00Z', '2027-01-01T09:00:00']) {
      expect(createJobSchema.safeParse({ ...base, scheduledAt }).success).toBe(false);
    }
  });
  it('converts offsets to the correct UTC instant', () => {
    const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const parsed = createJobSchema.parse({ ...base, scheduledAt: `${day}T09:00:00+05:30` });
    expect(parsed.scheduledAt?.toISOString()).toBe(`${day}T03:30:00.000Z`);
  });
  it('rejects a user ID supplied by the client', () => {
    expect(createJobSchema.safeParse({ ...base, userId: FILE_ID }).success).toBe(false);
  });
});

describe('account input', () => {
  it('normalises email and enforces password length', () => {
    const base = { name: 'A', email: '  Me@Example.COM ', password: 'long-enough-pw' };
    expect(registerSchema.parse(base).email).toBe('me@example.com');
    expect(registerSchema.safeParse({ ...base, password: 'short' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, password: 'é'.repeat(37) }).success).toBe(false);
  });
  it('validates timezones and does not allow changing the role', () => {
    expect(updateProfileSchema.safeParse({ timezone: 'Asia/Kolkata' }).success).toBe(true);
    expect(updateProfileSchema.safeParse({ timezone: 'Mars/Base' }).success).toBe(false);
    expect(updateProfileSchema.safeParse({ timezone: '+05:30' }).success).toBe(false);
    expect(updateProfileSchema.safeParse({ role: 'ADMIN' }).success).toBe(false);
  });
});

describe('isStorable', () => {
  it('finds unstorable text at any depth', () => {
    expect(isStorable({ a: ['fine', { b: 1 }] })).toBe(true);
    expect(isStorable({ a: [{ b: 'x\0y' }] })).toBe(false);
    expect(isStorable({ 'k\0': 1 })).toBe(false);
    expect(isStorable('\ud800')).toBe(false);
  });
});
