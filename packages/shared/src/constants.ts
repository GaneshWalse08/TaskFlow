export const JOB_TYPES = [
  'EMAIL_SIMULATION',
  'PDF_REPORT',
  'IMAGE_RESIZE',
  'CSV_PROCESSING',
  'DATA_TRANSFORM',
  'HTTP_REQUEST',
  'DEMO_TASK',
] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const JOB_PRIORITIES = ['CRITICAL', 'HIGH', 'NORMAL', 'LOW'] as const;
export type JobPriority = (typeof JOB_PRIORITIES)[number];

export const JOB_STATUSES = [
  'CREATED',
  'SCHEDULED',
  'QUEUED',
  'RUNNING',
  'RETRYING',
  'COMPLETED',
  'FAILED',
  'TIMED_OUT',
  'CANCELLED',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const EXECUTION_STATUSES = [
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'TIMED_OUT',
  /** The worker disappeared, and the job was given to another one. */
  'STALLED',
  /** The worker shut down before the attempt finished, and handed the job back. */
  'INTERRUPTED',
] as const;
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

export const BACKOFF_TYPES = ['FIXED', 'EXPONENTIAL'] as const;
export type BackoffType = (typeof BACKOFF_TYPES)[number];
