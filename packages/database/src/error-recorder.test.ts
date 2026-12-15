import { describe, expect, it } from 'vitest';
import { fingerprint } from './error-recorder.ts';

describe('fingerprint', () => {
  const key = (message: string, service = 'api') => fingerprint(service, new Error(message));

  it('is the same for repeats that differ only in IDs, numbers and quoted values', () => {
    expect(key('Job 01a27939-834a-72e3-88e3-4e0cb796bc70 took 31 ms for "ada"')).toBe(
      key('Job 01a2793a-0000-72e3-88e3-4e0cb796bc71 took 9 ms for "linus"'),
    );
  });

  it('differs between messages, services and error types', () => {
    const keys = [key('a'), key('b'), key('a', 'worker'), fingerprint('api', new TypeError('a'))];
    expect(new Set(keys).size).toBe(4);
  });
});
