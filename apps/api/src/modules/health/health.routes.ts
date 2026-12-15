import { Router } from 'express';
import type { AppContext } from '../../context.ts';

const CHECK_TIMEOUT_MS = 2000;

interface CheckResult {
  status: 'up' | 'down';
  latencyMs: number;
}

async function check(probe: () => Promise<unknown>): Promise<CheckResult> {
  const started = performance.now();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), CHECK_TIMEOUT_MS);
  });
  let status: CheckResult['status'] = 'up';
  try {
    await Promise.race([probe(), timeout]);
  } catch {
    // The reason is not returned: this endpoint is public.
    status = 'down';
  } finally {
    clearTimeout(timer);
  }
  return { status, latencyMs: Math.round(performance.now() - started) };
}

export function healthRoutes({ prisma, redis }: AppContext): Router {
  const router = Router();

  /** Is the process running? Deliberately ignores dependencies, so an outage does not cause restarts. */
  router.get('/live', (_req, res) => {
    res.json({ data: { status: 'ok', uptimeSeconds: Math.floor(process.uptime()) } });
  });

  /** Can the API do useful work right now? */
  router.get('/ready', async (_req, res) => {
    const [postgres, redisCheck] = await Promise.all([
      check(() => prisma.$queryRaw`SELECT 1`),
      check(() => redis.ping()),
    ]);
    const ready = postgres.status === 'up' && redisCheck.status === 'up';
    res
      .status(ready ? 200 : 503)
      .json({ data: { status: ready ? 'ready' : 'unavailable', checks: { postgres, redis: redisCheck } } });
  });

  return router;
}
