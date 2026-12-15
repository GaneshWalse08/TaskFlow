/**
 * A failure whose message is safe to show to the job's owner. Retried unless it
 * is a PermanentError. Any other error type is retried too, but users see only a
 * generic message, because the original may contain internal details.
 */
export class JobError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'JobError';
  }
}

/** Retrying would fail the same way, or could repeat something that must not be repeated. */
export class PermanentError extends JobError {
  override name = 'PermanentError';
}

/** The attempt ran longer than the job's timeout. */
export class JobTimeoutError extends JobError {
  override name = 'JobTimeoutError';
  constructor(seconds: number) {
    super('TIMEOUT', `The job did not finish within ${seconds} seconds`);
  }
}

/** The worker is shutting down. The job goes back to the queue without using up an attempt. */
export class InterruptedError extends Error {
  override name = 'InterruptedError';
}

/** Another worker has taken over the job, so this attempt must stop and record nothing. */
export class LockLostError extends Error {
  override name = 'LockLostError';
}

export function describeFailure(err: unknown): { code: string; message: string; permanent: boolean } {
  if (err instanceof JobError) {
    return { code: err.code, message: err.message.slice(0, 1000), permanent: err instanceof PermanentError };
  }
  return { code: 'UNEXPECTED_ERROR', message: 'The job failed unexpectedly', permanent: false };
}
