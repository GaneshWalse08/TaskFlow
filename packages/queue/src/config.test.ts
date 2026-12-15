import { JOB_PRIORITIES } from '@taskflow/shared';
import { describe, expect, it } from 'vitest';
import { PRIORITY_ROUTES, toQueueEntry, type QueueableJob } from './config.ts';

const job: QueueableJob = {
  id: '01a27939-834a-72e3-88e3-4e0cb796bc70',
  type: 'DEMO_TASK',
  priority: 'NORMAL',
  scheduledAt: null,
  maxAttempts: 4,
  backoffType: 'EXPONENTIAL',
  backoffDelayMs: 2000,
  dispatchVersion: 1,
  traceId: '01a27939-834a-72e3-88e3-4e0cb796bc71',
};

describe('priority routing', () => {
  it('ranks more important jobs first within each queue and never uses rank 0', () => {
    expect(PRIORITY_ROUTES.CRITICAL.queue).toBe(PRIORITY_ROUTES.HIGH.queue);
    expect(PRIORITY_ROUTES.CRITICAL.rank).toBeLessThan(PRIORITY_ROUTES.HIGH.rank);
    expect(PRIORITY_ROUTES.NORMAL.queue).toBe(PRIORITY_ROUTES.LOW.queue);
    expect(PRIORITY_ROUTES.NORMAL.rank).toBeLessThan(PRIORITY_ROUTES.LOW.rank);
    for (const priority of JOB_PRIORITIES) expect(PRIORITY_ROUTES[priority].rank).toBeGreaterThan(0);
  });
});

describe('toQueueEntry', () => {
  it('sends only identifiers and the retry policy', () => {
    const entry = toQueueEntry(job);
    expect(entry.data).toEqual({ jobId: job.id, dispatchVersion: 1, traceId: job.traceId });
    expect(entry.opts).toMatchObject({ attempts: 4, backoff: { type: 'exponential', delay: 2000 }, delay: 0 });
  });

  it('computes the delay, and runs overdue jobs immediately', () => {
    const now = Date.UTC(2027, 0, 1);
    expect(toQueueEntry({ ...job, scheduledAt: new Date(now + 5000) }, now).opts.delay).toBe(5000);
    expect(toQueueEntry({ ...job, scheduledAt: new Date(now - 5000) }, now).opts.delay).toBe(0);
  });

  it('keeps the same message ID until the job is edited', () => {
    const id = toQueueEntry(job).opts.jobId;
    expect(toQueueEntry({ ...job, scheduledAt: new Date() }).opts.jobId).toBe(id);
    expect(toQueueEntry({ ...job, dispatchVersion: 2 }).opts.jobId).not.toBe(id);
    // BullMQ rejects custom IDs containing a colon.
    expect(id).not.toContain(':');
  });
});
