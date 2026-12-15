import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, startApi, type TestApi } from './harness.ts';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api.stop());

describe('registration and login', () => {
  it('registers, signs in and never returns the password hash', async () => {
    const { client, email, id } = await api.signUp();
    const me = await client.get('/api/auth/me').expect(200);
    expect(me.body.data).toMatchObject({ id, email, role: 'USER' });
    expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|tokenVersion/);

    const stored = await api.prisma.user.findUniqueOrThrow({ where: { id } });
    expect(stored.passwordHash).toMatch(/^\$2b\$/);
    expect(stored.passwordHash).not.toContain(PASSWORD);

    const login = await api.anonymous().post('/api/auth/login').send({ email: email.toUpperCase(), password: PASSWORD }).expect(200);
    const cookie = String(login.headers['set-cookie']);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
  });

  it('allows only one account per email, even when requests race', async () => {
    const body = { name: 'Race', email: `${randomUUID()}@example.com`, password: PASSWORD };
    const results = await Promise.all([1, 2, 3].map(() => api.anonymous().post('/api/auth/register').send(body)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });

  it('gives the same answer for an unknown email and a wrong password', async () => {
    const { email } = await api.signUp();
    const wrong = await api.anonymous().post('/api/auth/login').send({ email, password: 'wrong-password' }).expect(401);
    const unknown = await api.anonymous().post('/api/auth/login').send({ email: 'nobody@example.com', password: 'x' }).expect(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it('rejects an attempt to register as admin', async () => {
    const body = { name: 'A', email: 'evil@example.com', password: PASSWORD, role: 'ADMIN' };
    await api.anonymous().post('/api/auth/register').send(body).expect(400);
  });
});

describe('sessions', () => {
  it('requires a valid session on protected routes', async () => {
    for (const path of ['/api/auth/me', '/api/jobs', `/api/jobs/${randomUUID()}`, '/api/job-types', '/api/not-a-route']) {
      const res = await api.anonymous().get(path).expect(401);
      expect(res.body.error).toMatchObject({ code: 'UNAUTHORIZED', requestId: expect.any(String) });
    }
  });

  it('rejects forged, unsigned and expired tokens', async () => {
    const { id } = await api.signUp();
    const claims = { sub: id, tv: 0, iss: 'taskflow' };
    const tokens = [
      jwt.sign(claims, 'some-other-secret'),
      jwt.sign(claims, '', { algorithm: 'none' }),
      jwt.sign(claims, api.config.JWT_SECRET, { expiresIn: -10 }),
      'garbage',
    ];
    for (const token of tokens) {
      await api.anonymous().get('/api/auth/me').set('Cookie', `taskflow_session=${token}`).expect(401);
    }
  });

  it('logs out', async () => {
    const { client } = await api.signUp();
    await client.post('/api/auth/logout').expect(204);
    await client.get('/api/auth/me').expect(401);
  });

  it('ends other sessions when the password changes', async () => {
    const { client, email } = await api.signUp();
    const other = api.anonymous();
    await other.post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);

    await client.post('/api/auth/change-password').send({ currentPassword: 'wrong', newPassword: 'a-brand-new-password' }).expect(400);
    await client.post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'a-brand-new-password' }).expect(200);

    await client.get('/api/auth/me').expect(200);
    await other.get('/api/auth/me').expect(401);
    await api.anonymous().post('/api/auth/login').send({ email, password: PASSWORD }).expect(401);
  });
});

describe('request protection', () => {
  it('refuses writes from other sites', async () => {
    const { client } = await api.signUp();
    await client.post('/api/auth/logout').set('Origin', 'https://evil.example').expect(403);
    await client.post('/api/auth/logout').set('Origin', 'null').expect(403);
    await client.post('/api/auth/logout').set('Origin', 'http://allowed.test').expect(204);
  });

  it('sends CORS headers to allowed origins only', async () => {
    const good = await api.anonymous().get('/health/live').set('Origin', 'http://allowed.test');
    const bad = await api.anonymous().get('/health/live').set('Origin', 'https://evil.example');
    expect(good.headers['access-control-allow-origin']).toBe('http://allowed.test');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('keeps passwords, cookies and tokens out of the logs', async () => {
    await api.signUp();
    expect(api.logs.length).toBeGreaterThan(0);
    expect(api.logs.join('')).not.toMatch(new RegExp(`${PASSWORD}|taskflow_session|eyJ`));
  });

  it('reports malformed JSON as a client error', async () => {
    const res = await api.anonymous().post('/api/auth/login').type('json').send('{oops').expect(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
  });
});
