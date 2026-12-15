import { Prisma, type PrismaClient } from '@taskflow/database';
import { QUEUE_NAMES, type QueueName } from '@taskflow/queue';
import { WORKER_OFFLINE_AFTER_MS } from '@taskflow/shared';
import type { Period } from './period.ts';

/** More workers than this are left out of the table, but still count in the chart. */
const MAX_LISTED = 50;

/**
 * The most jobs that were waiting in each queue during each point, from samples
 * taken once a minute. Null where nothing was sampled, so that missing data is
 * never shown as an empty queue.
 */
export async function queueHistory(prisma: PrismaClient, time: Period) {
  const rows = await prisma.$queryRaw<{ at: Date; queue: QueueName | null; waiting: number | null }[]>`
    WITH bucket AS (${time.points}), sample AS (
      SELECT ${time.pointOf(Prisma.sql`"sampledAt"`)} AS "at", "queue", max("waiting") AS "waiting"
      FROM "QueueSnapshot" WHERE "sampledAt" >= ${time.start} GROUP BY 1, 2
    )
    SELECT "at", "queue", "waiting" FROM bucket LEFT JOIN sample USING ("at") ORDER BY "at"`;
  const points = new Map<number, { at: Date } & Record<QueueName, number | null>>();
  for (const { at, queue, waiting } of rows) {
    const point = points.get(at.getTime()) ?? { at, ...(Object.fromEntries(QUEUE_NAMES.map((name) => [name, null])) as Record<QueueName, null>) };
    if (queue) point[queue] = waiting;
    points.set(at.getTime(), point);
  }
  return [...points.values()];
}

interface UtilizationRow {
  at: Date;
  workerId: string | null;
  name: string | null;
  capacitySeconds: number;
  busySeconds: number;
}

/**
 * Utilization is the share of slot time spent on jobs: a worker with 5 slots that
 * ran one job for the whole period was 20% utilized. Slot time counts only while
 * the worker was alive, so a short-lived worker is judged on its own lifetime.
 */
export async function workerUtilization(prisma: PrismaClient, time: Period) {
  const offlineAfter = `${WORKER_OFFLINE_AFTER_MS} milliseconds`;
  const at = Prisma.sql`p."at"`;
  // Seconds of a point that fall between two moments.
  const overlap = (from: Prisma.Sql, to: Prisma.Sql) =>
    Prisma.sql`greatest(0, extract(epoch FROM least(${to}, ${time.endOf(at)}) - greatest(${from}, ${at})))`;
  const workerFrom = Prisma.sql`greatest(w."startedAt", ${time.start})`;
  const jobFrom = Prisma.sql`greatest(e."startedAt", ${time.start})`;
  // A crashed worker's last attempt is closed much later, by the worker that takes over.
  const jobTo = Prisma.sql`least(coalesce(e."completedAt", now()), w."endedAt")`;

  const [rows, counts] = await Promise.all([
    prisma.$queryRaw<UtilizationRow[]>`
      WITH bucket AS (${time.points}), alive AS (
        SELECT w."id", w."name", w."concurrency", w."startedAt",
          CASE
            WHEN w."stoppedAt" IS NOT NULL THEN w."stoppedAt"
            WHEN w."lastHeartbeatAt" < now() - ${offlineAfter}::interval THEN w."lastHeartbeatAt"
            ELSE now()
          END AS "endedAt"
        FROM "Worker" w WHERE w."lastHeartbeatAt" >= ${time.start}
      ), capacity AS (
        SELECT w."id", p."at", sum(${overlap(workerFrom, Prisma.sql`w."endedAt"`)} * w."concurrency")::float AS "seconds"
        FROM alive w CROSS JOIN LATERAL ${time.pointsBetween(workerFrom, Prisma.sql`w."endedAt"`)} AS p("at")
        GROUP BY 1, 2
      ), busy AS (
        SELECT w."id", p."at", sum(${overlap(jobFrom, jobTo)})::float AS "seconds"
        FROM "JobExecution" e JOIN alive w ON w."id" = e."workerId"
        CROSS JOIN LATERAL ${time.pointsBetween(jobFrom, jobTo)} AS p("at")
        WHERE e."completedAt" >= ${time.start} OR e."status" = 'RUNNING'
        GROUP BY 1, 2
      )
      SELECT bucket."at", w."id" AS "workerId", w."name",
        coalesce(c."seconds", 0) AS "capacitySeconds", coalesce(b."seconds", 0) AS "busySeconds"
      FROM bucket
      LEFT JOIN capacity c ON c."at" = bucket."at"
      LEFT JOIN alive w ON w."id" = c."id"
      LEFT JOIN busy b ON b."id" = c."id" AND b."at" = c."at"
      ORDER BY bucket."at"`,
    prisma.$queryRaw<{ workerId: string; completed: number; failed: number }[]>`
      SELECT e."workerId", count(*) FILTER (WHERE e."status" = 'COMPLETED')::int AS "completed",
        count(*) FILTER (WHERE e."status" IN ('FAILED', 'TIMED_OUT'))::int AS "failed"
      FROM "JobExecution" e WHERE e."completedAt" >= ${time.start} AND e."workerId" IS NOT NULL
      GROUP BY 1`,
  ]);

  const total = (of: UtilizationRow[]) => {
    const capacity = of.reduce((sum, row) => sum + row.capacitySeconds, 0);
    const busySeconds = of.reduce((sum, row) => sum + row.busySeconds, 0);
    // Null when no worker was running: that is not the same as idle workers.
    return { busySeconds, utilization: capacity > 0 ? Math.min(1, busySeconds / capacity) : null };
  };
  const byId = Map.groupBy(rows.filter((row) => row.workerId !== null), (row) => row.workerId!);
  const countsById = new Map(counts.map((row) => [row.workerId, row]));
  const workers = [...byId].map(([id, own]) => ({
    id,
    name: own[0]!.name!,
    ...total(own),
    completed: countsById.get(id)?.completed ?? 0,
    failed: countsById.get(id)?.failed ?? 0,
  }));
  return {
    utilization: total(rows).utilization,
    series: [...Map.groupBy(rows, (row) => row.at.getTime()).values()].map((own) => ({ at: own[0]!.at, utilization: total(own).utilization })),
    workers: workers.sort((a, b) => b.busySeconds - a.busySeconds).slice(0, MAX_LISTED),
  };
}
