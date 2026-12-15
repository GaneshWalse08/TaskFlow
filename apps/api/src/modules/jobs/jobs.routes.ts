import { createJobSchema, idParamSchema, JOB_TYPE_REGISTRY, listJobsSchema, updateJobSchema } from '@taskflow/validation';
import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../../context.ts';
import { currentUser } from '../../middleware/authenticate.ts';
import { validate } from '../../utils/validate.ts';
import { createJobsService } from './jobs.service.ts';

const jobTypeList = Object.entries(JOB_TYPE_REGISTRY).map(([type, definition]) => ({
  type,
  label: definition.label,
  description: definition.description,
  payloadSchema: z.toJSONSchema(definition.payloadSchema, { io: 'input' }),
}));

export function jobRoutes(ctx: AppContext): Router {
  const service = createJobsService(ctx);
  const router = Router();

  router.get('/job-types', (_req, res) => {
    res.json({ data: jobTypeList });
  });

  router.post('/jobs', async (req, res) => {
    const { job, replayed } = await service.create(currentUser(req), validate(createJobSchema, req.body), String(req.id));
    req.log.info({ jobId: job.id, type: job.type, replayed }, 'Job accepted');
    res.status(replayed ? 200 : 201).json({ data: job, meta: { replayed } });
  });

  router.get('/jobs', async (req, res) => {
    const query = validate(listJobsSchema, req.query);
    const { jobs, total } = await service.list(currentUser(req).id, query);
    res.json({
      data: jobs,
      meta: { page: query.page, pageSize: query.pageSize, total, totalPages: Math.ceil(total / query.pageSize) },
    });
  });

  router.get('/jobs/:id', async (req, res) => {
    const { id } = validate(idParamSchema, req.params);
    res.json({ data: await service.get(currentUser(req).id, id) });
  });

  router.patch('/jobs/:id', async (req, res) => {
    const { id } = validate(idParamSchema, req.params);
    const job = await service.update(currentUser(req).id, id, validate(updateJobSchema, req.body), String(req.id));
    req.log.info({ jobId: id }, 'Job edited');
    res.json({ data: job });
  });

  router.delete('/jobs/:id', async (req, res) => {
    await service.archive(currentUser(req).id, validate(idParamSchema, req.params).id);
    res.status(204).end();
  });

  router.post('/jobs/:id/retry', async (req, res) => {
    const { id } = validate(idParamSchema, req.params);
    const job = await service.retry(currentUser(req).id, id, String(req.id));
    req.log.info({ jobId: id }, 'Job queued again');
    res.json({ data: job });
  });

  router.post('/jobs/:id/cancel', async (req, res) => {
    const { id } = validate(idParamSchema, req.params);
    const job = await service.cancel(currentUser(req).id, id);
    req.log.info({ jobId: id }, 'Job cancelled');
    res.json({ data: job });
  });

  return router;
}
