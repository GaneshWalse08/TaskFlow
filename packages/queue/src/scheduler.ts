import { randomUUID } from 'node:crypto';
import type { Job, JobSchedule, Prisma, PrismaClient } from '@taskflow/database';
import { FINISHED_STATUSES } from '@taskflow/shared';
import type { Logger } from '@taskflow/shared/node';
import { InvalidCronError, nextRun } from './cron.ts';
import type { Dispatcher } from './dispatcher.ts';
import type { EventPublisher } from './events.ts';

interface SchedulerDeps {
  prisma: PrismaClient;
  dispatcher: Dispatcher;
  events: EventPublisher;
  logger: Logger;
}

interface SchedulerOptions {
  maxPendingPerUser: number;
  maxPendingTotal: number;
  intervalMs?: number;
  batchSize?: number;
}

/**
 * Turns due schedules into jobs.
 *
 * PostgreSQL holds the next run time. Creating the job and moving the schedule
 * forward is one transaction on a locked row, so a run is never lost or created
 * twice, even when several API processes run this or one dies halfway through.
 */
export class Scheduler {
  readonly #deps: SchedulerDeps;
  readonly #options: Required<SchedulerOptions>;
  #timer: NodeJS.Timeout | undefined;
  #running: Promise<void> | undefined;

  constructor(deps: SchedulerDeps, options: SchedulerOptions) {
    this.#deps = deps;
    this.#options = { intervalMs: 1000, batchSize: 200, ...options };
  }

  /** Handles every schedule due at `now`. Returns the number of jobs created. */
  async tick(now = new Date()): Promise<number> {
    const { prisma, dispatcher, events, logger } = this.#deps;
    const due = await prisma.jobSchedule.findMany({
      where: { isActive: true, nextRunAt: { lte: now } },
      select: { id: true },
      orderBy: { nextRunAt: 'asc' },
      take: this.#options.batchSize,
    });
    if (due.length === 0) return 0;

    const unfinished = await prisma.job.count({ where: { status: { notIn: [...FINISHED_STATUSES] } } });
    const jobs: Job[] = [];
    for (const { id } of due) {
      try {
        const handled = await this.#trigger(id, now, unfinished + jobs.length >= this.#options.maxPendingTotal);
        if (!handled) continue;
        events.schedule(handled.schedule);
        if (handled.job) {
          jobs.push(handled.job);
          logger.info({ scheduleId: id, jobId: handled.job.id, traceId: handled.job.traceId }, 'Scheduled job created');
          events.job(handled.job);
        }
      } catch (err) {
        // One broken schedule must not hold up the rest.
        logger.error({ err, scheduleId: id }, 'Schedule could not be triggered');
      }
    }
    if (jobs.length > 0) {
      // If this fails the jobs stay CREATED, and the dispatcher's relay queues them.
      await dispatcher.dispatch(jobs).catch((err: unknown) => logger.warn({ err }, 'Scheduled jobs saved but not queued yet'));
    }
    return jobs.length;
  }

  #trigger(id: string, now: Date, systemFull: boolean): Promise<{ schedule: JobSchedule; job?: Job } | null> {
    return this.#deps.prisma.$transaction(async (tx) => {
      // Skips the row if another process has it, or has already handled this run.
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "JobSchedule"
        WHERE "id" = ${id}::uuid AND "isActive" AND "nextRunAt" <= ${now}
        FOR UPDATE SKIP LOCKED`;
      if (!locked) return null;
      const schedule = await tx.jobSchedule.findUniqueOrThrow({ where: { id } });
      const update = (data: Prisma.JobScheduleUncheckedUpdateInput) => tx.jobSchedule.update({ where: { id }, data });

      let nextRunAt: Date;
      try {
        // Counted from now, so runs missed during an outage produce one job, not a burst.
        nextRunAt = nextRun(schedule.cronExpression, schedule.timezone, now);
      } catch (err) {
        if (!(err instanceof InvalidCronError)) throw err;
        const reason = 'Paused: the cron expression has no further runs';
        return { schedule: await update({ isActive: false, nextRunAt: null, lastSkippedAt: now, lastSkipReason: reason }) };
      }

      const skipReason = systemFull ? 'The system had too many unfinished jobs' : await this.#reasonToSkip(tx, schedule);
      if (skipReason) {
        return { schedule: await update({ nextRunAt, lastSkippedAt: now, lastSkipReason: skipReason }) };
      }

      const { userId, name, description, type, payload, priority, maxAttempts, backoffType, backoffDelayMs, timeoutSeconds } = schedule;
      const [job] = await tx.job.createManyAndReturn({
        data: [
          {
            userId, name, description, type, payload: payload as Prisma.InputJsonValue, priority,
            maxAttempts, backoffType, backoffDelayMs, timeoutSeconds,
            scheduleId: id,
            scheduledFor: schedule.nextRunAt,
            // No request started this job, so it gets a trace of its own.
            traceId: randomUUID(),
          },
        ],
        // Only possible if an edit moved the schedule back to a run it already did.
        skipDuplicates: true,
      });
      return { schedule: await update({ nextRunAt, ...(job ? { lastRunAt: schedule.nextRunAt } : {}) }), job };
    });
  }

  async #reasonToSkip(tx: Prisma.TransactionClient, { id, userId }: JobSchedule): Promise<string | null> {
    const unfinished = { status: { notIn: [...FINISHED_STATUSES] } };
    if (await tx.job.findFirst({ where: { scheduleId: id, ...unfinished }, select: { id: true } })) {
      return 'The previous run had not finished';
    }
    const pending = await tx.job.count({ where: { userId, ...unfinished } });
    return pending >= this.#options.maxPendingPerUser ? 'You had too many unfinished jobs' : null;
  }

  start(): void {
    const run = () => {
      // A slow pass delays the next one instead of overlapping it.
      this.#running ??= this.tick()
        .then(() => undefined)
        .catch((err: unknown) => this.#deps.logger.error({ err }, 'Scheduler pass failed'))
        .finally(() => (this.#running = undefined));
    };
    this.#timer = setInterval(run, this.#options.intervalMs);
    run();
  }

  async stop(): Promise<void> {
    clearInterval(this.#timer);
    await this.#running;
  }
}
