import { Router } from 'express';
import { z } from 'zod';
import { currentUser, requireRole } from '../../middleware/authenticate.js';
import { audit } from '../../utils/audit.js';
import { notFound } from '../../utils/errors.js';
import { validate } from '../../utils/validate.js';

export const listErrorsSchema = z.strictObject({
  state: z.enum(['open', 'resolved']).default('open'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
const paramsSchema = z.object({ fingerprint: z.string().regex(/^[0-9a-f]{32}$/) });

/** Unexpected errors of every service. Messages can describe internals, so only administrators see them. */
export function errorRoutes({ prisma }) {
  const router = Router();
  router.use('/errors', requireRole('ADMIN'));

  router.get('/errors', async (req, res) => {
    const { state, page, pageSize } = validate(listErrorsSchema, req.query);
    const where = { resolvedAt: state === 'open' ? null : { not: null } };
    const [data, total] = await Promise.all([
      prisma.errorReport.findMany({ where, orderBy: { lastSeenAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      prisma.errorReport.count({ where }),
    ]);
    res.json({ data, meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  });

  /** Moves an error out of the open list. It comes back if it happens again. */
  router.post('/errors/:fingerprint/resolve', async (req, res) => {
    const { fingerprint } = validate(paramsSchema, req.params);
    const report = await prisma.$transaction(async (tx) => {
      const [updated] = await tx.errorReport.updateManyAndReturn({ where: { fingerprint }, data: { resolvedAt: new Date() } });
      if (!updated) throw notFound('Error');
      await audit(tx, { userId: currentUser(req).id, action: 'error.resolved', resourceType: 'error', resourceId: fingerprint });
      return updated;
    });
    res.json({ data: report });
  });

  return router;
}
