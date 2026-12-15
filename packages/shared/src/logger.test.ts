import { describe, expect, it } from 'vitest';
import { createLogger } from './logger.ts';

describe('logger', () => {
  it('writes structured JSON and redacts credentials and payloads', () => {
    const lines: string[] = [];
    const log = createLogger({ service: 'test', destination: { write: (line) => void lines.push(line) } });
    log.info({ jobId: 'j1', password: 'hunter2', body: { token: 'abc', payload: { a: 'private' } } }, 'hello');

    const entry = JSON.parse(lines[0]!);
    expect(entry).toMatchObject({ level: 'info', service: 'test', jobId: 'j1', msg: 'hello' });
    expect(Date.parse(entry.time)).not.toBeNaN();
    expect(lines[0]).not.toMatch(/hunter2|abc|private/);
  });

  it('reports errors with the IDs of every parent logger, and nothing else', () => {
    const seen: unknown[] = [];
    const log = createLogger({ service: 'test', destination: { write: () => undefined }, onError: (entry) => seen.push(entry) });
    const err = new Error('broken');
    const child = log.child({ jobId: 'j1' }).child({ executionId: 'e1', secret: 'x' });
    child.error({ err }, 'Doing a thing');
    child.warn({ err }, 'Only a warning');
    child.error('No error object');
    child.error({ err, res: {} }, 'Request summary');
    expect(seen).toEqual([{ service: 'test', during: 'Doing a thing', err, ids: { jobId: 'j1', executionId: 'e1' } }]);
  });
});
