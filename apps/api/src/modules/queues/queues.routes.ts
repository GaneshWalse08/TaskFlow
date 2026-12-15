import { QUEUE_NAMES, QUEUE_STATES, type QueueName } from '@taskflow/queue';
import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../../context.ts';
import { requireRole } from '../../middleware/authenticate.ts';
import { notFound } from '../../utils/errors.ts';
import { validate } from '../../utils/validate.ts';

export const inspectQueueSchema = z.strictObject({
  state: z.enum(QUEUE_STATES).default('waiting'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

function queueName(value: unknown): QueueName {
  const name = QUEUE_NAMES.find((known) => known === value);
  if (!name) throw notFound('Queue');
  return name;
}

export function queueRoutes({ queues }: AppContext): Router {
  const router = Router();

  // Counts cover all users but identify nobody, so any signed-in user may see them.
  router.get('/queues', async (_req, res) => {
    res.json({ data: await Promise.all(QUEUE_NAMES.map((name) => queues.stats(name))) });
  });

  router.get('/queues/:name/stats', async (req, res) => {
    res.json({ data: await queues.stats(queueName(req.params.name)) });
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
