import { PRIORITY_ROUTES, QUEUE_NAMES, QUEUE_STATES } from '@taskflow/queue';
import { Router } from 'express';
import { z } from 'zod';
import { requireRole } from '../../middleware/authenticate.js';
import { notFound } from '../../utils/errors.js';
import { validate } from '../../utils/validate.js';

export const inspectQueueSchema = z.strictObject({
  state: z.enum(QUEUE_STATES).default('waiting'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

function queueName(value) {
  const name = QUEUE_NAMES.find((known) => known === value);
  if (!name) throw notFound('Queue');
  return name;
}

export function queueRoutes({ prisma, queues }) {
  const router = Router();

  /** Jobs completed recently, from PostgreSQL because Redis keeps only a sample. */
  async function throughput() {
    const rows = await prisma.$queryRaw`
      SELECT j."priority",
        count(*) FILTER (WHERE e."completedAt" > now() - interval '1 minute')::int AS "lastMinute",
        count(*)::int AS "lastHour"
      FROM "JobExecution" e JOIN "Job" j ON j."id" = e."jobId"
      WHERE e."status" = 'COMPLETED' AND e."completedAt" > now() - interval '1 hour'
      GROUP BY j."priority"`;
    return Object.fromEntries(
      QUEUE_NAMES.map((name) => {
        const own = rows.filter(({ priority }) => PRIORITY_ROUTES[priority].queue === name);
        const sum = (key) => own.reduce((total, row) => total + row[key], 0);
        return [name, { lastMinute: sum('lastMinute'), lastHour: sum('lastHour') }];
      }),
    );
  }

  async function describe(names) {
    const [rates, ...stats] = await Promise.all([throughput(), ...names.map((name) => queues.stats(name))]);
    return stats.map((queue) => ({ ...queue, throughput: rates[queue.name] }));
  }

  // Counts cover all users but identify nobody, so any signed-in user may see them.
  router.get('/queues', async (_req, res) => {
    res.json({ data: await describe(QUEUE_NAMES) });
  });

  router.get('/queues/:name/stats', async (req, res) => {
    res.json({ data: (await describe([queueName(req.params.name)]))[0] });
  });

  // Lists other users' job IDs, so this one is for administrators.
  router.get('/queues/:name/jobs', requireRole('ADMIN'), async (req, res) => {
    const name = queueName(req.params.name);
    const { state, page, pageSize } = validate(inspectQueueSchema, req.query);
    const entries = await queues.inspect(name, state, (page - 1) * pageSize, pageSize);
    res.json({ data: entries, meta: { state, page, pageSize } });
  });

  return router;
}
