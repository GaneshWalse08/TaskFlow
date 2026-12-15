import { EXECUTION_STATUSES, JOB_TYPES } from '@taskflow/shared';
import { idParamSchema } from '@taskflow/validation';
import { Router } from 'express';
import { z } from 'zod';
import { currentUser } from '../../middleware/authenticate.js';
import { notFound } from '../../utils/errors.js';
import { contains } from '../../utils/search.js';
import { validate } from '../../utils/validate.js';

const date = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const milliseconds = z.coerce.number().int().min(0).max(2_000_000_000);

export const listExecutionsSchema = z.strictObject({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(EXECUTION_STATUSES).optional(),
  type: z.enum(JOB_TYPES).optional(),
  /** Part of the job's name. */
  search: z.string().trim().min(1).max(120).optional(),
  jobId: z.uuid().optional(),
  workerId: z.uuid().optional(),
  startedFrom: date.optional(),
  startedTo: date.optional(),
  minDurationMs: milliseconds.optional(),
  maxDurationMs: milliseconds.optional(),
});

const include = {
  worker: { select: { id: true, name: true } },
  artifact: { select: { id: true, fileName: true, contentType: true, sizeBytes: true } },
};

export function executionRoutes({ prisma }) {
  const router = Router();

  // Ownership always comes from the job, so every query filters through it.
  router.get('/jobs/:id/executions', async (req, res) => {
    const { id } = validate(idParamSchema, req.params);
    const job = await prisma.job.findFirst({ where: { id, userId: currentUser(req).id }, select: { id: true } });
    if (!job) throw notFound('Job');
    const data = await prisma.jobExecution.findMany({
      where: { jobId: id },
      include,
      orderBy: [{ runNumber: 'asc' }, { attemptNumber: 'asc' }],
    });
    res.json({ data });
  });

  router.get('/executions', async (req, res) => {
    const query = validate(listExecutionsSchema, req.query);
    const where = {
      job: { userId: currentUser(req).id, type: query.type, name: query.search ? contains(query.search) : undefined },
      jobId: query.jobId,
      workerId: query.workerId,
      status: query.status,
      startedAt: { gte: query.startedFrom, lte: query.startedTo },
      durationMs: { gte: query.minDurationMs, lte: query.maxDurationMs },
    };
    const [data, total] = await Promise.all([
      prisma.jobExecution.findMany({
        where,
        include: { ...include, job: { select: { name: true, type: true } } },
        omit: { output: true },
        orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      prisma.jobExecution.count({ where }),
    ]);
    const { page, pageSize } = query;
    res.json({ data, meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  });

  router.get('/executions/:id/logs', async (req, res) => {
    const { id } = validate(idParamSchema, req.params);
    res.json({ data: await readLogs(prisma, currentUser(req).id, id) });
  });

  return router;
}

async function readLogs(prisma, userId, executionId) {
  const execution = await prisma.jobExecution.findFirst({
    where: { id: executionId, job: { userId } },
    // Workers store a limited number of lines per execution, so no paging is needed.
    select: { logs: { select: { message: true, createdAt: true }, orderBy: { id: 'asc' } } },
  });
  if (!execution) throw notFound('Execution');
  return execution.logs;
}
