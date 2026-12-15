import { QueueUnavailableError } from '@taskflow/queue';
import { AppError } from '../utils/errors.js';

/** Expected failures raised by Express (malformed JSON, oversized bodies) or the queue. */
function fromLibrary(err) {
  if (err instanceof QueueUnavailableError) {
    return new AppError(503, 'QUEUE_UNAVAILABLE', 'The job queue is temporarily unavailable');
  }
  if (!(err instanceof Error) || !('status' in err) || typeof err.status !== 'number') return null;
  if (err.status === 413) return new AppError(413, 'PAYLOAD_TOO_LARGE', 'The request body is too large');
  if (err.status >= 400 && err.status < 500) return new AppError(err.status, 'BAD_REQUEST', 'The request could not be read');
  return null;
}

export const notFoundHandler = (req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', `No route for ${req.method} ${req.path}`));
};

export const errorHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  const known = err instanceof AppError ? err : fromLibrary(err);
  if (!known) req.log.error({ err }, 'Unhandled request error');

  // Unexpected errors can contain SQL or connection details, so only the log gets them.
  const { status, code, message, details } = known ?? new AppError(500, 'INTERNAL_ERROR', 'Something went wrong');
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}), requestId: req.id } });
};
