import type { JobStatus, JobType } from './constants.ts';
import type { WorkerHealth } from './worker-health.ts';

/** Sent only to the job's owner. */
export interface JobEvent {
  jobId: string;
  name: string;
  type: JobType;
  status: JobStatus;
  scheduleId: string | null;
  at: string;
}

/** Sent to every signed-in user, so it says nothing about jobs. */
export interface WorkerEvent {
  workerId: string;
  status: WorkerHealth;
}

export interface ScheduleEvent {
  scheduleId: string;
}

/**
 * What the API sends to browsers over Socket.IO. Events announce that something
 * changed; the page then reads the current state through the REST API.
 */
export interface ServerToClientEvents {
  job: (event: JobEvent) => void;
  worker: (event: WorkerEvent) => void;
  schedule: (event: ScheduleEvent) => void;
  /** Queue counts changed. Covers all users, so it carries no details. */
  queues: () => void;
}
