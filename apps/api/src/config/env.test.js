import { describe, expect, it } from 'vitest';
import { loadConfig } from './env.js';

const valid = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'x'.repeat(32),
};

describe('loadConfig', () => {
  it('applies secure defaults', () => {
    expect(loadConfig(valid)).toMatchObject({ COOKIE_SECURE: true, TRUST_PROXY_HOPS: 0, WEB_ORIGINS: [] });
  });

  it('rejects the example placeholder as a secret', () => {
    expect(() => loadConfig({ ...valid, JWT_SECRET: '__GENERATED__'.repeat(4) })).toThrow(/JWT_SECRET/);
  });

  it('names the bad variable without printing its value', () => {
    expect.assertions(2);
    try {
      loadConfig({ ...valid, JWT_SECRET: 'short-secret' });
    } catch (err) {
      expect(String(err)).toContain('JWT_SECRET');
      expect(String(err)).not.toContain('short-secret');
    }
  });
});
