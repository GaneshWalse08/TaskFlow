import type { JobStatus, JobType } from '@taskflow/shared';
import { JOB_STATUSES } from '@taskflow/shared';
import { timezoneSchema } from '@taskflow/validation';
import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../../context.ts';
import { currentUser } from '../../middleware/authenticate.ts';
import { validate } from '../../utils/validate.ts';

/** Time ranges, each with the size of one chart bar. */
const RANGES = {
  '24h': { unit: 'hour', buckets: 24 },
  '7d': { unit: 'day', buckets: 7 },
  '30d': { unit: 'day', buckets: 30 },
} as const;

export const analyticsSchema = z.strictObject({
  range: z.enum(['24h', '7d', '30d']).default('24h'),
  /** Where days begin. Defaults to the user's own timezone. */
  timezone: timezoneSchema.optional(),
});

/**
 * Figures about the signed-in user's own jobs, calculated from execution records.
 * An execution is one attempt, so a job that failed once and then succeeded counts
 * as one failure and one completion. Attempts lost to a worker crash or shutdown
 * say nothing about the job and are left out.
 */
export function analyticsRoutes({ prisma }: AppContext): Router {
  const router = Router();

  router.get('/analytics/overview', async (req, res) => {
    const userId = currentUser(req).id;
    const [jobs, [recent]] = await Promise.all([
      // Archived jobs are left out, so these numbers match the job list.
      prisma.job.groupBy({ by: ['status'], where: { userId, archivedAt: null }, _count: true }),
      prisma.$queryRaw<{ completed: number; failed: number; avgDurationMs: number | null; avgQueueWaitMs: number | null }[]>`
        SELECT
          count(*) FILTER (WHERE e."status" = 'COMPLETED')::int AS "completed",
          count(*) FILTER (WHERE e."status" IN ('FAILED', 'TIMED_OUT'))::int AS "failed",
          avg(e."durationMs") FILTER (WHERE e."status" = 'COMPLETED')::float AS "avgDurationMs",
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
    const query = validate(analyticsSchema, req.query);
    const timezone = query.timezone ?? user.timezone;
    const { unit, buckets } = RANGES[query.range];
    // Starts on a whole hour or local day, so the first bar is complete.
    const step = `1 ${unit}`;
    const span = `${buckets - 1} ${unit}`;

    const series = await prisma.$queryRaw<{ at: Date; completed: number; failed: number }[]>`
      WITH bucket AS (
        SELECT generate_series(
          date_add(date_trunc(${unit}, now(), ${timezone}), -(${span}::interval), ${timezone}),
          now(), ${step}::interval, ${timezone}
        ) AS "at"
      ), finished AS (
        SELECT date_trunc(${unit}, e."completedAt", ${timezone}) AS "at", e."status"
        FROM "JobExecution" e JOIN "Job" j ON j."id" = e."jobId"
        WHERE j."userId" = ${user.id}::uuid AND e."completedAt" >= (SELECT min("at") FROM bucket)
      )
      SELECT bucket."at",
        count(*) FILTER (WHERE f."status" = 'COMPLETED')::int AS "completed",
        count(*) FILTER (WHERE f."status" IN ('FAILED', 'TIMED_OUT'))::int AS "failed"
      FROM bucket LEFT JOIN finished f ON f."at" = bucket."at"
      GROUP BY bucket."at" ORDER BY bucket."at"`;
    const since = series[0]!.at;

    const [byType, failures, [timing]] = await Promise.all([
      prisma.$queryRaw<{ type: JobType; completed: number; failed: number; avgDurationMs: number | null; p95DurationMs: number | null }[]>`
        SELECT j."type",
          count(*) FILTER (WHERE e."status" = 'COMPLETED')::int AS "completed",
          count(*) FILTER (WHERE e."status" IN ('FAILED', 'TIMED_OUT'))::int AS "failed",
          avg(e."durationMs") FILTER (WHERE e."status" = 'COMPLETED')::float AS "avgDurationMs",
          percentile_cont(0.95) WITHIN GROUP (ORDER BY e."durationMs") FILTER (WHERE e."status" = 'COMPLETED') AS "p95DurationMs"
        FROM "JobExecution" e JOIN "Job" j ON j."id" = e."jobId"
        WHERE j."userId" = ${user.id}::uuid AND e."completedAt" >= ${since}
          AND e."status" IN ('COMPLETED', 'FAILED', 'TIMED_OUT')
        GROUP BY j."type" ORDER BY count(*) DESC, j."type"`,
      prisma.$queryRaw<{ code: string; count: number }[]>`
        SELECT e."errorCode" AS "code", count(*)::int AS "count"
        FROM "JobExecution" e JOIN "Job" j ON j."id" = e."jobId"
        WHERE j."userId" = ${user.id}::uuid AND e."completedAt" >= ${since}
          AND e."status" IN ('FAILED', 'TIMED_OUT') AND e."errorCode" IS NOT NULL
        GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 10`,
      prisma.$queryRaw<{ avgDurationMs: number | null; avgQueueWaitMs: number | null }[]>`
        SELECT avg(e."durationMs") FILTER (WHERE e."status" = 'COMPLETED')::float AS "avgDurationMs",
          avg(e."queueWaitMs")::float AS "avgQueueWaitMs"
        FROM "JobExecution" e JOIN "Job" j ON j."id" = e."jobId"
        WHERE j."userId" = ${user.id}::uuid AND e."completedAt" >= ${since}`,
    ]);
    const sum = (key: 'completed' | 'failed') => series.reduce((total, point) => total + point[key], 0);
    const totals = { completed: sum('completed'), failed: sum('failed') };
    res.json({
      data: {
        range: query.range,
        timezone,
        unit,
        totals: { ...totals, successRate: successRate(totals), ...timing! },
        series,
        byType,
        failures,
      },
    });
  });

  return router;
}

/** Null, not zero, when nothing has finished. */
function successRate({ completed, failed }: { completed: number; failed: number }): number | null {
  return completed + failed === 0 ? null : completed / (completed + failed);
}
