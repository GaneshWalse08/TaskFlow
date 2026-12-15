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
});
