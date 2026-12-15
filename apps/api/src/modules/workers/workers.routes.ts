import type { Prisma, User, Worker } from '@taskflow/database';
import { workerHealth, workerHeartbeatKey, type WorkerHealth } from '@taskflow/shared';
import { idParamSchema } from '@taskflow/validation';
import { Router } from 'express';
import type { AppContext } from '../../context.ts';
import { currentUser } from '../../middleware/authenticate.ts';
import { notFound } from '../../utils/errors.ts';
import { validate } from '../../utils/validate.ts';

/** Workers silent for longer than this are left out of lists. Their history is kept. */
const LISTED_FOR_MS = 24 * 3600 * 1000;
const MAX_LISTED = 200;

export function workerRoutes({ prisma, redis }: AppContext): Router {
  const router = Router();

  /** The newest heartbeat from either channel, so an outage of one does not hide a live worker. */
  async function lastSeen(workers: Worker[]): Promise<Date[]> {
    const fromDatabase = workers.map((worker) => worker.lastHeartbeatAt);
    if (workers.length === 0) return fromDatabase;
    const beats = await redis.mget(workers.map((worker) => workerHeartbeatKey(worker.id))).catch(() => []);
    return fromDatabase.map((date, i) => new Date(Math.max(date.getTime(), Date.parse(beats[i] ?? '') || 0)));
  }

  async function present(workers: Worker[], user: User) {
    const ids = { in: workers.map((worker) => worker.id) };
    const [seen, counts, running] = await Promise.all([
      lastSeen(workers),
      prisma.jobExecution.groupBy({ by: ['workerId', 'status'], where: { workerId: ids }, _count: true }),
      prisma.jobExecution.findMany({
        where: { workerId: ids, status: 'RUNNING' },
        select: { workerId: true, startedAt: true, job: { select: { id: true, name: true, type: true, userId: true } } },
      }),
    ]);
    return workers.map((worker, i) => {
      const status: WorkerHealth = workerHealth(worker.status, seen[i]!);
      const count = (...statuses: string[]) =>
        counts.filter((c) => c.workerId === worker.id && statuses.includes(c.status)).reduce((sum, c) => sum + c._count, 0);
      const current = status === 'OFFLINE' ? [] : running.filter((execution) => execution.workerId === worker.id);
      return {
        id: worker.id,
        name: worker.name,
        status,
        concurrency: worker.concurrency,
        activeJobs: current.length,
        // Workers are shared, but job details belong to their owner.
        currentJobs: current
          .filter(({ job }) => job.userId === user.id)
          .map(({ startedAt, job: { id, name, type } }) => ({ id, name, type, startedAt })),
        completedCount: count('COMPLETED'),
        failedCount: count('FAILED', 'TIMED_OUT'),
        lastHeartbeatAt: seen[i],
        lastActivityAt: worker.lastActivityAt,
        startedAt: worker.startedAt,
        stoppedAt: worker.stoppedAt,
        ...(user.role === 'ADMIN' ? { hostname: worker.hostname, processId: worker.processId } : {}),
      };
    });
  }

  const recent = (): Prisma.WorkerFindManyArgs => ({
    where: { lastHeartbeatAt: { gt: new Date(Date.now() - LISTED_FOR_MS) } },
    orderBy: { startedAt: 'desc' },
    take: MAX_LISTED,
  });

  router.get('/workers', async (req, res) => {
    res.json({ data: await present(await prisma.worker.findMany(recent()), currentUser(req)) });
  });

  // Must come before /workers/:id.
  router.get('/workers/health', async (_req, res) => {
    const workers = await prisma.worker.findMany(recent());
    const seen = await lastSeen(workers);
    const byStatus: Partial<Record<WorkerHealth, number>> = {};
    let capacity = 0;
    workers.forEach((worker, i) => {
      const status = workerHealth(worker.status, seen[i]!);
      byStatus[status] = (byStatus[status] ?? 0) + 1;
      if (status === 'IDLE' || status === 'PROCESSING') capacity += worker.concurrency;
    });
    const available = (byStatus.IDLE ?? 0) + (byStatus.PROCESSING ?? 0);
    res.json({ data: { available, capacity, byStatus } });
  });

  router.get('/workers/:id', async (req, res) => {
    const { id } = validate(idParamSchema, req.params);
    const worker = await prisma.worker.findUnique({ where: { id } });
    if (!worker) throw notFound('Worker');
    res.json({ data: (await present([worker], currentUser(req)))[0] });
  });

  return router;
}
