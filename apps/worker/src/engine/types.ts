import type { JobArtifact, Prisma } from '@taskflow/database';
import type { JobType } from '@taskflow/shared';
import type { SideEffects } from './side-effects.ts';

export interface JobContext {
  jobId: string;
  userId: string;
  runNumber: number;
  /** Attempts in this run that ended in failure or timeout. Crashes and shutdowns are not counted. */
  failedAttempts: number;
  /** Aborted on timeout, shutdown or a lost lock. Handlers must stop promptly. */
  signal: AbortSignal;
  /** Adds a line to the execution log that the job's owner can read. */
  log(message: string): Promise<void>;
  /** Loads an uploaded file that belongs to the job's owner. */
  loadFile(fileId: string): Promise<JobArtifact>;
  sideEffects: SideEffects;
}

export interface OutputFile {
  fileName: string;
  contentType: string;
  data: Uint8Array;
}

export interface JobResult {
  /** Small JSON summary stored with the execution. */
  output: Prisma.InputJsonObject;
  /** Saved in the same transaction as the result, so a superseded attempt leaves no file behind. */
  file?: OutputFile;
}

/** The payload has already been validated against the job type's schema. */
export interface JobHandler<Payload> {
  execute(payload: Payload, ctx: JobContext): Promise<JobResult>;
}

// Each payload type is checked where its handler is defined; the registry is keyed by job type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type JobHandlers = Readonly<Record<JobType, JobHandler<any>>>;
