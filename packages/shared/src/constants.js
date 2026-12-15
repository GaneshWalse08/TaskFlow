export const JOB_TYPES = [
  'EMAIL_SIMULATION',
  'PDF_REPORT',
  'IMAGE_RESIZE',
  'CSV_PROCESSING',
  'DATA_TRANSFORM',
  'HTTP_REQUEST',
  'DEMO_TASK',
];

export const JOB_PRIORITIES = ['CRITICAL', 'HIGH', 'NORMAL', 'LOW'];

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
];

export const EXECUTION_STATUSES = [
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'TIMED_OUT',
  /** The worker disappeared, and the job was given to another one. */
  'STALLED',
  /** The worker shut down before the attempt finished, and handed the job back. */
  'INTERRUPTED',
];

export const BACKOFF_TYPES = ['FIXED', 'EXPONENTIAL'];
