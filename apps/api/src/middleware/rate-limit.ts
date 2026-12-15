import type { RequestHandler } from 'express';
import type { AppContext } from '../context.ts';
import { AppError } from '../utils/errors.ts';

interface RateLimitOptions {
  name: string;
  limit: number;
  windowMs: number;
}

/**
 * Fixed-window limit per client IP. Counts live in Redis so all API instances
 * share them. While Redis is down each instance counts in memory, so an outage
 * loosens the limit instead of removing it.
 */
export function rateLimit({ redis, logger }: AppContext, { name, limit, windowMs }: RateLimitOptions): RequestHandler {
  let memory = { window: -1, counts: new Map<string, number>() };

  const countInMemory = (window: number, ip: string) => {
    if (memory.window !== window) memory = { window, counts: new Map() };
    const count = (memory.counts.get(ip) ?? 0) + 1;
    memory.counts.set(ip, count);
    return count;
  };

  return async (req, res, next) => {
    const now = Date.now();
    const window = Math.floor(now / windowMs);
    const ip = req.ip ?? 'unknown';
    const key = `taskflow:ratelimit:${name}:${ip}:${window}`;

    let count: number;
    try {
      const results = await redis.multi().incr(key).pexpire(key, windowMs).exec();
      count = Number(results?.[0]?.[1]);
      if (!Number.isFinite(count)) throw new Error('Unexpected rate limit reply');
    } catch (err) {
      logger.debug({ err }, 'Rate limit using in-memory counter');
      count = countInMemory(window, ip);
    }

    const resetSeconds = Math.ceil(((window + 1) * windowMs - now) / 1000);
    res.setHeader('RateLimit-Limit', limit);
    res.setHeader('RateLimit-Remaining', Math.max(0, limit - count));
    res.setHeader('RateLimit-Reset', resetSeconds);
    if (count > limit) {
      res.setHeader('Retry-After', resetSeconds);
      throw new AppError(429, 'RATE_LIMITED', `Too many requests. Try again in ${resetSeconds} seconds.`);
    }
    next();
  };
}
