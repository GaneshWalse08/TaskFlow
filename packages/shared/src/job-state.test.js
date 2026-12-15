import { describe, expect, it } from 'vitest';
import { JOB_STATUSES } from './constants.js';
import { canTransition, FINISHED_STATUSES, isFinished, statusesThatCanBecome } from './job-state.js';

describe('job state machine', () => {
  it('allows the normal path', () => {
    expect(canTransition('CREATED', 'QUEUED')).toBe(true);
    expect(canTransition('QUEUED', 'RUNNING')).toBe(true);
    expect(canTransition('RUNNING', 'COMPLETED')).toBe(true);
  });

  it('allows retry after failure but never after completion or cancellation', () => {
    expect(canTransition('RUNNING', 'RETRYING')).toBe(true);
    expect(canTransition('RETRYING', 'RUNNING')).toBe(true);
    expect(canTransition('FAILED', 'CREATED')).toBe(true);
    expect(canTransition('TIMED_OUT', 'CREATED')).toBe(true);
    expect(canTransition('COMPLETED', 'CREATED')).toBe(false);
    expect(canTransition('CANCELLED', 'CREATED')).toBe(false);
  });

  it('only lets jobs that are not executing be cancelled', () => {
    expect(statusesThatCanBecome('CANCELLED').sort()).toEqual(
      ['CREATED', 'QUEUED', 'RETRYING', 'SCHEDULED'].sort(),
    );
  });

  it('lets a worker claim a job before it is recorded as queued', () => {
    expect(canTransition('CREATED', 'RUNNING')).toBe(true);
  });

  it('never skips execution to reach COMPLETED', () => {
    expect(statusesThatCanBecome('COMPLETED')).toEqual(['RUNNING']);
  });

  it('has no self transitions', () => {
    for (const status of JOB_STATUSES) expect(canTransition(status, status)).toBe(false);
  });

  it('never moves a finished job directly to running', () => {
    for (const status of FINISHED_STATUSES) {
      expect(isFinished(status)).toBe(true);
      expect(canTransition(status, 'RUNNING')).toBe(false);
    }
  });
});
