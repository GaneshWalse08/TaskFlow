import { JOB_TYPE_REGISTRY } from '@taskflow/validation';
import { describe, expect, it } from 'vitest';
import { PermanentError } from '../engine/errors.js';
import { summarizeCsv } from '../engine/tasks/csv.js';
import { transformRecords } from '../engine/tasks/transform.js';
import { runInThread } from '../engine/thread-runner.js';
import { isPublicAddress } from './http.js';
import { createHandlers } from './index.js';

it('has a handler for every job type', () => {
  expect(Object.keys(createHandlers({})).sort()).toEqual(Object.keys(JOB_TYPE_REGISTRY).sort());
});

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1',
    '255.255.255.255', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1',
    '2002:7f00:1::', '2001:db8::1', 'ff02::1',
  ])('blocks %s', (address) => expect(isPublicAddress(address)).toBe(false));
  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111'])('allows %s', (address) =>
    expect(isPublicAddress(address)).toBe(true));
});

describe('summarizeCsv', () => {
  const run = (text, summarize = []) => summarizeCsv({ text, delimiter: ',', summarize });
  it('summarises numbers and reports cells it skipped', () => {
    expect(run('region,total\n"north, upper",10\nsouth,\neast,x\nwest,-4', ['total'])).toEqual({
      rowCount: 4,
      columns: ['region', 'total'],
      summary: { total: { count: 2, skipped: 2, sum: 6, min: -4, max: 10, average: 3 } },
    });
  });
  it('rejects malformed CSV and unknown columns', () => {
    expect(() => run('a,b\n1,2,3')).toThrow(/could not be read/);
    expect(() => run('a,b\n1,2', ['c'])).toThrow('Columns not found: c');
  });
});

describe('transformRecords', () => {
  const people = [{ name: 'Ann', age: 40 }, { name: 'Bob', age: 25 }, { name: 'Cy', age: null }];
  it('applies operations in order', () => {
    expect(
      transformRecords({
        records: people,
        operations: [
          { op: 'filter', field: 'age', operator: 'gt', value: 18 },
          { op: 'sort', field: 'age', direction: 'asc' },
          { op: 'rename', from: 'name', to: 'who' },
          { op: 'pick', fields: ['who'] },
        ],
      }),
    ).toEqual([{ who: 'Bob' }, { who: 'Ann' }]);
  });
  it('treats special property names as plain data', () => {
    const [row] = transformRecords({ records: [{ a: 1 }], operations: [{ op: 'rename', from: 'a', to: '__proto__' }] });
    expect(Object.hasOwn(row, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
  });
});

describe('runInThread', () => {
  const input = { text: 'a\n1', delimiter: ',', summarize: ['a'] };
  it('returns results and input errors', async () => {
    const { signal } = new AbortController();
    expect((await runInThread('summarizeCsv', input, signal)).rowCount).toBe(1);
    await expect(runInThread('summarizeCsv', { ...input, summarize: ['z'] }, signal)).rejects.toBeInstanceOf(PermanentError);
  });
  it('stops a busy thread promptly when aborted', async () => {
    const text = `a\n${'1\n'.repeat(6_000_000)}`;
    const started = Date.now();
    await expect(runInThread('summarizeCsv', { ...input, text }, AbortSignal.timeout(300))).rejects.toThrow(/timeout/i);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});
