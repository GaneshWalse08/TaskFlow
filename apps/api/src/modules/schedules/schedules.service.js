import { InvalidCronError, nextRuns } from '@taskflow/queue';
import { audit } from '../../utils/audit.js';
import { AppError, badRequest, conflict, notFound } from '../../utils/errors.js';
import { checkPayload } from '../jobs/payload.js';

const PREVIEW_RUNS = 5;

/** Like nextRuns, but a bad expression becomes a 400 for that field. */
export function upcomingRuns(cronExpression, timezone, count = PREVIEW_RUNS) {
  try {
    return nextRuns(cronExpression, timezone, count);
  } catch (err) {
    if (!(err instanceof InvalidCronError)) throw err;
    throw badRequest('Some fields are invalid', [{ path: 'cronExpression', message: err.message }]);
  }
}

/** Every query filters by userId, as in the jobs service. */
export function createSchedulesService({ config, prisma, events }) {
  async function get(userId, id) {
    const schedule = await prisma.jobSchedule.findFirst({ where: { id, userId } });
    if (!schedule) throw notFound('Schedule');
    return schedule;
  }

  /** Applies a change only while `condition` holds. Returns null if it does not. */
  async function changeIf(userId, id, condition, data, action) {
    const changed = await prisma.$transaction(async (tx) => {
      const [schedule] = await tx.jobSchedule.updateManyAndReturn({ where: { ...condition, id, userId }, data });
      if (schedule) await audit(tx, { userId, action, resourceType: 'schedule', resourceId: id });
      return schedule ?? null;
    });
    if (changed) events.schedule(changed);
    return changed;
  }

  return {
    get,

    async create(user, input) {
      const timezone = input.timezone ?? user.timezone;
      const [nextRunAt] = upcomingRuns(input.cronExpression, timezone, 1);
      const data = {
        ...input,
        userId: user.id,
        payload: await checkPayload(prisma, user.id, input.type, input.payload),
        timezone,
        nextRunAt,
        maxAttempts: input.maxAttempts ?? user.defaultMaxAttempts,
        backoffType: input.backoffType ?? user.defaultBackoffType,
        backoffDelayMs: input.backoffDelayMs ?? user.defaultBackoffDelayMs,
        timeoutSeconds: input.timeoutSeconds ?? user.defaultTimeoutSeconds,
      };
      const created = await prisma.$transaction(async (tx) => {
        // One creation at a time per user, so parallel requests cannot pass the limit together.
        await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${user.id}::uuid FOR NO KEY UPDATE`;
        if ((await tx.jobSchedule.count({ where: { userId: user.id } })) >= config.MAX_SCHEDULES_PER_USER) {
          throw new AppError(429, 'SCHEDULE_LIMIT', `You can have at most ${config.MAX_SCHEDULES_PER_USER} schedules`);
        }
        const schedule = await tx.jobSchedule.create({ data });
        await audit(tx, { userId: user.id, action: 'schedule.created', resourceType: 'schedule', resourceId: schedule.id });
        return schedule;
      });
      events.schedule(created);
      return created;
    },

    /** The number of schedules per user is limited, so the list is not paged. */
    async list(userId) {
      const schedules = await prisma.jobSchedule.findMany({
        where: { userId },
        omit: { payload: true },
        include: {
          jobs: { select: { id: true, status: true, scheduledFor: true }, orderBy: { scheduledFor: 'desc' }, take: 1 },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
      return schedules.map(({ jobs, ...schedule }) => ({ ...schedule, lastJob: jobs[0] ?? null }));
    },

    /** Changes apply to future runs. Jobs already created keep the settings they started with. */
    async update(userId, id, { payload, ...fields }) {
      const before = await get(userId, id);
      const timingChanged = fields.cronExpression !== undefined || fields.timezone !== undefined;
      const [nextRunAt] = timingChanged
        ? upcomingRuns(fields.cronExpression ?? before.cronExpression, fields.timezone ?? before.timezone, 1)
        : [];
      const data = {
        ...fields,
        ...(payload === undefined ? {} : { payload: await checkPayload(prisma, userId, before.type, payload) }),
        ...(timingChanged && before.isActive ? { nextRunAt } : {}),
      };
      // Timing was worked out from `before`, so it must not have changed since.
      const unchanged = { isActive: before.isActive, cronExpression: before.cronExpression, timezone: before.timezone };
      const updated = await changeIf(userId, id, unchanged, data, 'schedule.updated');
      if (updated) return updated;
      await get(userId, id);
      throw conflict('SCHEDULE_CHANGED', 'The schedule was changed by another request. Reload it and try again.');
    },

    async pause(userId, id) {
      const data = { isActive: false, nextRunAt: null };
      const paused = await changeIf(userId, id, { isActive: true }, data, 'schedule.paused');
      if (paused) return paused;
      await get(userId, id);
      throw conflict('SCHEDULE_PAUSED', 'This schedule is already paused');
    },

    /** Continues from the next run. Runs missed while paused are not made up. */
    async resume(userId, id) {
      const { isActive, cronExpression, timezone } = await get(userId, id);
      if (!isActive) {
        const [nextRunAt] = upcomingRuns(cronExpression, timezone, 1);
        const data = { isActive: true, nextRunAt, lastSkippedAt: null, lastSkipReason: null };
        const resumed = await changeIf(userId, id, { isActive: false, cronExpression, timezone }, data, 'schedule.resumed');
        if (resumed) return resumed;
      }
      throw conflict('SCHEDULE_ACTIVE', 'This schedule is already active');
    },

    /** Jobs it created stay in the history. */
    async remove(userId, id) {
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.jobSchedule.deleteMany({ where: { id, userId } });
        if (count === 0) throw notFound('Schedule');
        await audit(tx, { userId, action: 'schedule.deleted', resourceType: 'schedule', resourceId: id });
      });
      events.schedule({ id, userId });
    },
  };
}
