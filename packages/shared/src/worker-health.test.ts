import { expect, it } from 'vitest';
import { workerHealth } from './worker-health.ts';

it.each([
  ['PROCESSING', 1_000, 'PROCESSING'],
  ['PROCESSING', 14_000, 'PROCESSING'],
  ['PROCESSING', 20_000, 'UNHEALTHY'],
  ['IDLE', 50_000, 'OFFLINE'],
  ['OFFLINE', 0, 'OFFLINE'],
] as const)('%s, silent for %i ms, is %s', (reported, silentFor, expected) => {
  const now = Date.now();
  expect(workerHealth(reported, new Date(now - silentFor), now)).toBe(expected);
});
