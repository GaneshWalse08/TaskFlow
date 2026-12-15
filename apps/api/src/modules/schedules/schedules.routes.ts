import { createScheduleSchema, idParamSchema, previewScheduleSchema, updateScheduleSchema } from '@taskflow/validation';
import { Router } from 'express';
import type { AppContext } from '../../context.ts';
import { currentUser } from '../../middleware/authenticate.ts';
import { validate } from '../../utils/validate.ts';
import { createSchedulesService, upcomingRuns } from './schedules.service.ts';

export function scheduleRoutes(ctx: AppContext): Router {
  const service = createSchedulesService(ctx);
  const router = Router();

  router.post('/schedules', async (req, res) => {
    const schedule = await service.create(currentUser(req), validate(createScheduleSchema, req.body));
    req.log.info({ scheduleId: schedule.id, type: schedule.type }, 'Schedule created');
    res.status(201).json({ data: schedule });
  });

  router.get('/schedules', async (req, res) => {
    res.json({ data: await service.list(currentUser(req).id) });
  });

  // Must come before /schedules/:id.
  router.get('/schedules/preview', (req, res) => {
    const { cronExpression, timezone } = validate(previewScheduleSchema, req.query);
    res.json({ data: { nextRuns: upcomingRuns(cronExpression, timezone) } });
  });

  router.get('/schedules/:id', async (req, res) => {
    const schedule = await service.get(currentUser(req).id, validate(idParamSchema, req.params).id);
    const nextRuns = schedule.isActive ? upcomingRuns(schedule.cronExpression, schedule.timezone) : [];
    res.json({ data: { ...schedule, nextRuns } });
  });

  router.patch('/schedules/:id', async (req, res) => {
    const { id } = validate(idParamSchema, req.params);
    res.json({ data: await service.update(currentUser(req).id, id, validate(updateScheduleSchema, req.body)) });
  });

  router.post('/schedules/:id/pause', async (req, res) => {
    res.json({ data: await service.pause(currentUser(req).id, validate(idParamSchema, req.params).id) });
  });

  router.post('/schedules/:id/resume', async (req, res) => {
    res.json({ data: await service.resume(currentUser(req).id, validate(idParamSchema, req.params).id) });
  });

  router.delete('/schedules/:id', async (req, res) => {
    await service.remove(currentUser(req).id, validate(idParamSchema, req.params).id);
    res.status(204).end();
  });

  return router;
}
