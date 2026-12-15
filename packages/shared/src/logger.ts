import { pino, type DestinationStream, type Logger } from 'pino';

export type { Logger };

const REDACTED_KEYS = ['password', 'currentPassword', 'newPassword', 'passwordHash', 'token', 'cookie', 'authorization', 'payload'];

export interface LoggerOptions {
  service: string;
  level?: string;
  pretty?: boolean;
  destination?: DestinationStream;
}

/**
 * Structured JSON logger. `payload` is redacted along with credentials because
 * job payloads are user data and may contain anything.
 */
export function createLogger({ service, level = 'info', pretty = false, destination }: LoggerOptions): Logger {
  const options = {
    level,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label: string) => ({ level: label }) },
    redact: {
      paths: REDACTED_KEYS.flatMap((key) => [key, `*.${key}`, `*.*.${key}`]),
      censor: '[redacted]',
    },
  };
  if (destination) return pino(options, destination);
  return pretty
    ? pino({ ...options, formatters: {}, transport: { target: 'pino-pretty', options: { ignore: 'pid,hostname' } } })
    : pino(options);
}
