import { JOB_STATUSES, type JobStatus } from './constants.ts';

/**
 * The only legal job status changes. Every status write must be a conditional
 * update guarded by `statusesThatCanBecome`, so that two processes racing on the
 * same job (for example a cancel and a worker claim) cannot both succeed.
 */
export const JOB_TRANSITIONS: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
  CREATED: ['QUEUED', 'SCHEDULED', 'CANCELLED'],
  SCHEDULED: ['QUEUED', 'RUNNING', 'CANCELLED'],
  QUEUED: ['RUNNING', 'CANCELLED'],
  RUNNING: ['COMPLETED', 'RETRYING', 'FAILED', 'TIMED_OUT'],
  RETRYING: ['RUNNING', 'CANCELLED', 'FAILED'],
  COMPLETED: [],
  // Manual retry starts a new run.
  FAILED: ['QUEUED'],
  TIMED_OUT: ['QUEUED'],
  CANCELLED: [],
};

/** Statuses in which nothing further happens unless a user acts. */
export const FINISHED_STATUSES = [
  'COMPLETED',
  'FAILED',
  'TIMED_OUT',
  'CANCELLED',
] as const satisfies readonly JobStatus[];

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return JOB_TRANSITIONS[from].includes(to);
}

export function statusesThatCanBecome(to: JobStatus): JobStatus[] {
  return JOB_STATUSES.filter((from) => canTransition(from, to));
}

export function isFinished(status: JobStatus): boolean {
  return (FINISHED_STATUSES as readonly JobStatus[]).includes(status);
}
