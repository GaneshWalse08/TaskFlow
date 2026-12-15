import type {
  BackoffType, ExecutionStatus, JobPriority, JobStatus, JobType, WorkerHealth,
} from '@taskflow/shared';

/** API responses as the browser receives them. Dates are ISO strings in UTC. */

export interface User {
  id: string;
  name: string;
  email: string;
  role: 'USER' | 'ADMIN';
  timezone: string;
  defaultMaxAttempts: number;
  defaultBackoffType: BackoffType;
  defaultBackoffDelayMs: number;
  defaultTimeoutSeconds: number;
  notifyOnFailure: boolean;
  notifyOnSuccess: boolean;
  createdAt: string;
}

/** Settings shared by jobs and schedules. */
interface Template {
  id: string;
  name: string;
  description: string | null;
  type: JobType;
  priority: JobPriority;
  maxAttempts: number;
  backoffType: BackoffType;
  backoffDelayMs: number;
  timeoutSeconds: number;
  createdAt: string;
}

export interface JobSummary extends Template {
  status: JobStatus;
  scheduledAt: string | null;
  scheduleId: string | null;
  scheduledFor: string | null;
  runNumber: number;
  queuedAt: string | null;
  archivedAt: string | null;
  updatedAt: string;
  /** Attempts in the current run. */
  attempts: number;
}

export interface JobDetails extends Omit<JobSummary, 'attempts'> {
  /** Null for jobs created before tracing was added. */
  traceId: string | null;
  payload: Record<string, unknown>;
}

export interface Execution {
  id: string;
  jobId: string;
  workerId: string | null;
  runNumber: number;
  attemptNumber: number;
  status: ExecutionStatus;
  startedAt: string;
  completedAt: string | null;
  durationMs: number | null;
  queueWaitMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  output?: Record<string, unknown> | null;
  worker: { id: string; name: string } | null;
  artifact: { id: string; fileName: string; contentType: string; sizeBytes: number } | null;
}

export interface ExecutionWithJob extends Execution {
  job: { name: string; type: JobType };
}

export interface LogLine {
  message: string;
  createdAt: string;
}

export interface Schedule extends Template {
  cronExpression: string;
  timezone: string;
  isActive: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  lastSkippedAt: string | null;
  lastSkipReason: string | null;
}

export interface ScheduleSummary extends Schedule {
  lastJob: { id: string; status: JobStatus; scheduledFor: string } | null;
}

export interface ScheduleDetails extends Schedule {
  payload: Record<string, unknown>;
  nextRuns: string[];
}

export interface WorkerInfo {
  id: string;
  name: string;
  status: WorkerHealth;
  concurrency: number;
  activeJobs: number;
  /** Only the user's own jobs. */
  currentJobs: { id: string; name: string; type: JobType; startedAt: string }[];
  completedCount: number;
  failedCount: number;
  lastHeartbeatAt: string;
  lastActivityAt: string | null;
  startedAt: string;
  stoppedAt: string | null;
  /** Administrators only. */
  hostname?: string;
  processId?: number;
}

export const QUEUE_STATES = ['waiting', 'active', 'delayed', 'failed', 'completed'] as const;
export type QueueState = (typeof QUEUE_STATES)[number];

export interface QueueInfo {
  name: string;
  priorities: JobPriority[];
  counts: Record<QueueState, number>;
  waitingByPriority: Partial<Record<JobPriority, number>>;
  throughput: { lastMinute: number; lastHour: number };
}

export interface QueueEntry {
  jobId: string;
  dispatchVersion: number;
  type: JobType;
  attemptsMade: number;
  addedAt: string;
  dueAt: string;
}

export interface ExecutionTotals {
  completed: number;
  failed: number;
  successRate: number | null;
  avgDurationMs: number | null;
  avgQueueWaitMs: number | null;
}

export interface Overview {
  jobs: { total: number; byStatus: Record<JobStatus, number> };
  last24Hours: ExecutionTotals;
}

export type TimeUnit = 'minute' | 'hour' | 'day';

interface Period {
  timezone: string;
  unit: TimeUnit;
}

export interface SeriesPoint {
  at: string;
  completed: number;
  failed: number;
  avgDurationMs: number | null;
  p95DurationMs: number | null;
  avgQueueWaitMs: number | null;
  p95QueueWaitMs: number | null;
}

export interface JobAnalytics extends Period {
  totals: ExecutionTotals & { retries: number };
  series: SeriesPoint[];
  byType: { type: JobType; completed: number; failed: number; avgDurationMs: number | null; p95DurationMs: number | null }[];
  failures: { code: string; count: number }[];
}

/** Covers all users. */
export interface PerformanceAnalytics extends Period {
  totals: ExecutionTotals & { p95QueueWaitMs: number | null; perMinute: number };
  series: SeriesPoint[];
  /** Null where no sample was taken. */
  backlog: { at: string; 'jobs-priority': number | null; 'jobs-standard': number | null }[];
}

export interface WorkerAnalytics extends Period {
  /** Null when no worker was running. */
  utilization: number | null;
  series: { at: string; utilization: number | null }[];
  workers: { id: string; name: string; utilization: number | null; busySeconds: number; completed: number; failed: number }[];
}

export interface ErrorReport {
  fingerprint: string;
  service: string;
  name: string;
  message: string;
  stack: string | null;
  context: Record<string, string>;
  count: number;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
}

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}
