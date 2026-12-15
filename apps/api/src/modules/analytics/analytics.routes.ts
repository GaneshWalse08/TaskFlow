import { Prisma } from '@taskflow/database';
import type { JobStatus, JobType } from '@taskflow/shared';
import { JOB_PRIORITIES, JOB_STATUSES, JOB_TYPES } from '@taskflow/shared';
import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../../context.ts';
import { currentUser } from '../../middleware/authenticate.ts';
import { validate } from '../../utils/validate.ts';
import { period, periodSchema } from './period.ts';
import { queueHistory, workerUtilization } from './platform.ts';

export { periodSchema } from './period.ts';
export const jobAnalyticsSchema = periodSchema.extend({
  type: z.enum(JOB_TYPES).optional(),
  priority: z.enum(JOB_PRIORITIES).optional(),
});

interface Timing {
  avgDurationMs: number | null;
  p95DurationMs: number | null;
  avgQueueWaitMs: number | null;
  p95QueueWaitMs: number | null;
}
interface Point extends Timing {
  at: Date;
  completed: number;
  failed: number;
}

const COMPLETED = Prisma.sql`e."status" = 'COMPLETED'`;
const FAILED = Prisma.sql`e."status" IN ('FAILED', 'TIMED_OUT')`;
const COUNTS = Prisma.sql`
  count(*) FILTER (WHERE ${COMPLETED})::int AS "completed",
  count(*) FILTER (WHERE ${FAILED})::int AS "failed"`;
/** Durations cover completed attempts, because a failure can end at any moment. */
const TIMING = Prisma.sql`
  avg(e."durationMs") FILTER (WHERE ${COMPLETED})::float AS "avgDurationMs",
  percentile_cont(0.95) WITHIN GROUP (ORDER BY e."durationMs") FILTER (WHERE ${COMPLETED}) AS "p95DurationMs",
  avg(e."queueWaitMs")::float AS "avgQueueWaitMs",
  percentile_cont(0.95) WITHIN GROUP (ORDER BY e."queueWaitMs") AS "p95QueueWaitMs"`;

/**
 * Figures calculated from execution records. An execution is one attempt, so a
 * job that failed once and then succeeded counts as one failure and one
 * completion. Attempts lost to a worker crash or shutdown say nothing about the
 * job and are left out.
 *
 * `overview` and `jobs` cover the signed-in user's own jobs. `workers` and
 * `performance` cover the whole platform and identify no jobs or users.
 */
export function analyticsRoutes({ prisma }: AppContext): Router {
  const router = Router();

  router.get('/analytics/overview', async (req, res) => {
    const userId = currentUser(req).id;
    const [jobs, [recent]] = await Promise.all([
      // Archived jobs are left out, so these numbers match the job list.
      prisma.job.groupBy({ by: ['status'], where: { userId, archivedAt: null }, _count: true }),
      prisma.$queryRaw<{ completed: number; failed: number; avgDurationMs: number | null; avgQueueWaitMs: number | null }[]>`
        SELECT ${COUNTS},
          avg(e."durationMs") FILTER (WHERE ${COMPLETED})::float AS "avgDurationMs",
          avg(e."queueWaitMs")::float AS "avgQueueWaitMs"
        FROM "JobExecution" e JOIN "Job" j ON j."id" = e."jobId"
        WHERE j."userId" = ${userId}::uuid AND e."completedAt" > now() - interval '24 hours'`,
    ]);
    const byStatus = Object.fromEntries(JOB_STATUSES.map((status) => [status, 0])) as Record<JobStatus, number>;
    for (const { status, _count } of jobs) byStatus[status] = _count;
    res.json({
      data: {
        jobs: { total: jobs.reduce((sum, { _count }) => sum + _count, 0), byStatus },
        last24Hours: { ...recent!, successRate: successRate(recent!) },
      },
    });
  });

  router.get('/analytics/jobs', async (req, res) => {
    const user = currentUser(req);
    const { type, priority, ...query } = validate(jobAnalyticsSchema, req.query);
    const time = period(query, user);
    const source = Prisma.sql`
      FROM "JobExecution" e JOIN "Job" j ON j."id" = e."jobId"
      WHERE j."userId" = ${user.id}::uuid AND e."completedAt" >= ${time.start}
        ${type ? Prisma.sql`AND j."type" = ${type}::"JobType"` : Prisma.empty}
        ${priority ? Prisma.sql`AND j."priority" = ${priority}::"JobPriority"` : Prisma.empty}`;

    const [series, [totals], byType, failures] = await Promise.all([
      prisma.$queryRaw<Point[]>(timeSeries(time, source)),
      prisma.$queryRaw<(Timing & { completed: number; failed: number; retries: number })[]>`
        SELECT ${COUNTS}, ${TIMING},
          -- Attempts that a failure made necessary. Recovery after a lost worker is not a retry.
          count(*) FILTER (WHERE EXISTS (
            SELECT 1 FROM "JobExecution" previous
            WHERE previous."jobId" = e."jobId" AND previous."runNumber" = e."runNumber"
              AND previous."attemptNumber" = e."attemptNumber" - 1 AND previous."status" IN ('FAILED', 'TIMED_OUT')
          ))::int AS "retries"
        ${source}`,
      prisma.$queryRaw<{ type: JobType; completed: number; failed: number; avgDurationMs: number | null; p95DurationMs: number | null }[]>`
        SELECT j."type", ${COUNTS},
          avg(e."durationMs") FILTER (WHERE ${COMPLETED})::float AS "avgDurationMs",
          percentile_cont(0.95) WITHIN GROUP (ORDER BY e."durationMs") FILTER (WHERE ${COMPLETED}) AS "p95DurationMs"
        ${source} AND (${COMPLETED} OR ${FAILED})
        GROUP BY j."type" ORDER BY count(*) DESC, j."type"`,
      prisma.$queryRaw<{ code: string; count: number }[]>`
        SELECT e."errorCode" AS "code", count(*)::int AS "count"
        ${source} AND ${FAILED} AND e."errorCode" IS NOT NULL
        GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`,
    ]);
    res.json({
      data: {
        range: time.range, timezone: time.timezone, unit: time.unit,
        totals: { ...totals!, successRate: successRate(totals!) },
        series, byType, failures,
      },
    });
  });

  router.get('/analytics/performance', async (req, res) => {
    const time = period(validate(periodSchema, req.query), currentUser(req));
    const source = Prisma.sql`FROM "JobExecution" e WHERE e."completedAt" >= ${time.start}`;
    const [series, [totals], [recent], backlog] = await Promise.all([
      prisma.$queryRaw<Point[]>(timeSeries(time, source)),
      prisma.$queryRaw<(Timing & { completed: number; failed: number })[]>`SELECT ${COUNTS}, ${TIMING} ${source}`,
      prisma.$queryRaw<{ perMinute: number }[]>`
        SELECT count(*)::float / 5 AS "perMinute" FROM "JobExecution" e
        WHERE ${COMPLETED} AND e."completedAt" > now() - interval '5 minutes'`,
      queueHistory(prisma, time),
    ]);
    res.json({
      data: {
        range: time.range, timezone: time.timezone, unit: time.unit,
        totals: { ...totals!, successRate: successRate(totals!), ...recent! },
        series, backlog,
      },
    });
  });

  router.get('/analytics/workers', async (req, res) => {
    const time = period(validate(periodSchema, req.query), currentUser(req));
    res.json({
      data: { range: time.range, timezone: time.timezone, unit: time.unit, ...(await workerUtilization(prisma, time)) },
    });
  });

  return router;
}

/** One row per point of the period, including points where nothing finished. */
function timeSeries(time: ReturnType<typeof period>, source: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`
    WITH bucket AS (${time.points}), finished AS (
      SELECT ${time.pointOf(Prisma.sql`e."completedAt"`)} AS "at", ${COUNTS}, ${TIMING} ${source} GROUP BY 1
    )
    SELECT "at", coalesce("completed", 0) AS "completed", coalesce("failed", 0) AS "failed",
      "avgDurationMs", "p95DurationMs", "avgQueueWaitMs", "p95QueueWaitMs"
    FROM bucket LEFT JOIN finished USING ("at") ORDER BY "at"`;
}

/** Null, not zero, when nothing has finished. */
function successRate({ completed, failed }: { completed: number; failed: number }): number | null {
  return completed + failed === 0 ? null : completed / (completed + failed);
}
