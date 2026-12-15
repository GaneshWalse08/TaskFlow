import { pino } from 'pino';

const REDACTED_KEYS = ['password', 'currentPassword', 'newPassword', 'passwordHash', 'token', 'cookie', 'authorization', 'payload'];

const ERROR_LEVEL = 50;
const ID_KEYS = ['traceId', 'jobId', 'executionId', 'workerId', 'scheduleId', 'task', 'queue'];

/**
 * Structured JSON logger. `payload` is redacted along with credentials because
 * job payloads are user data and may contain anything.
 */
export function createLogger({ service, level = 'info', pretty = false, destination, onError }) {
  const options = {
    level,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    redact: {
      paths: REDACTED_KEYS.flatMap((key) => [key, `*.${key}`, `*.*.${key}`]),
      censor: '[redacted]',
    },
    hooks: {
      logMethod(args, method, numericLevel) {
        const [fields, text] = args;
        // Summary lines of HTTP requests also hold an error. The real one was logged before them.
        if (onError && numericLevel >= ERROR_LEVEL && hasError(fields) && !('res' in fields)) {
          const known = { ...this.bindings(), ...fields };
          const ids = ID_KEYS.flatMap((key) => (typeof known[key] === 'string' ? [[key, known[key]]] : []));
          onError({ service, during: String(text ?? ''), err: fields.err, ids: Object.fromEntries(ids) });
        }
        method.apply(this, args);
      },
    },
  };
  if (destination) return pino(options, destination);
  return pretty
    ? pino({ ...options, formatters: {}, transport: { target: 'pino-pretty', options: { ignore: 'pid,hostname' } } })
    : pino(options);
}

function hasError(fields) {
  return typeof fields === 'object' && fields !== null && 'err' in fields && fields.err instanceof Error;
}
