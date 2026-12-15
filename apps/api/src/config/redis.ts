import type { Logger } from '@taskflow/shared/node';
import { Redis } from 'ioredis';

/**
 * Connection for request handling. It fails fast: while Redis is down a command
 * rejects immediately rather than holding the HTTP request open. Reconnection
 * continues in the background.
 */
export function createRedis(url: string, logger: Logger): Redis {
  const redis = new Redis(url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 5000),
  });

  // Log changes of state only; ioredis emits an error for every failed attempt.
  let down = false;
  redis.on('ready', () => {
    down = false;
    logger.info('Redis connected');
  });
  redis.on('error', (err: Error) => {
    if (!down) logger.error({ err }, 'Redis unavailable; reconnecting');
    down = true;
  });
  return redis;
}
