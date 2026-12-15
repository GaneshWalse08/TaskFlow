import type { Job, PrismaClient } from '@taskflow/database';
import { WORKER_OFFLINE_AFTER_MS } from '@taskflow/shared';
import type { Logger } from '@taskflow/shared/node';
import type { EventPublisher } from './events.ts';
import type { JobQueues } from './job-queues.ts';

interface DispatcherDeps {
  prisma: PrismaClient;
  queues: JobQueues;
  events: EventPublisher;
  logger: Logger;
}

/** What an event says about a job. */
const EVENT_FIELDS = { id: true, userId: true, name: true, type: true, status: true, scheduleId: true } as const;

interface DispatcherOptions {
  relayIntervalMs?: number;
  reconcileIntervalMs?: number;
  /** Leaves new jobs to the request that created them before stepping in. */
  relayAfterMs?: number;
  batchSize?: number;
}

/**
 * Moves jobs from PostgreSQL into the queue.
 *
 * The two systems cannot share a transaction, so the job is committed first and
 * enqueued second. Anything interrupted in between is found and repeated here.
 * Every step can safely run twice or in several processes at once: adding to the
 * queue is idempotent and status changes are conditional.
 */
export class Dispatcher {
  readonly #deps: DispatcherDeps;
  readonly #options: Required<DispatcherOptions>;
  #timers: NodeJS.Timeout[] = [];
  #running = new Map<string, Promise<void>>();

  constructor(deps: DispatcherDeps, options: DispatcherOptions = {}) {
    this.#deps = deps;
    this.#options = { relayIntervalMs: 5000, reconcileIntervalMs: 300_000, relayAfterMs: 5000, batchSize: 500, ...options };
  }

  /** Enqueues committed jobs. Throws QueueUnavailableError when Redis is down. */
  async dispatch(jobs: readonly Job[]): Promise<void> {
    if (jobs.length === 0) return;
    const { prisma, queues, events } = this.#deps;
    await queues.add(jobs);

    const now = new Date();
    const isDelayed = (job: Job) => job.scheduledAt !== null && job.scheduledAt > now;
    const mark = async (group: Job[], data: { status: 'QUEUED'; queuedAt: Date } | { status: 'SCHEDULED' }) =>
      group.length === 0
        ? []
        : prisma.job.updateManyAndReturn({
            // A fast worker may have claimed the job already. Then this changes nothing.
            where: { status: 'CREATED', OR: matchVersions(group) },
            data,
            select: EVENT_FIELDS,
          });
    const marked = [
      ...(await mark(jobs.filter((job) => !isDelayed(job)), { status: 'QUEUED', queuedAt: now })),
      ...(await mark(jobs.filter(isDelayed), { status: 'SCHEDULED' })),
    ];
    marked.forEach((job) => events.job(job));
    const markedIds = new Set(marked.map((job) => job.id));

    // If a job was cancelled or edited meanwhile, its message is dead. Workers
    // would ignore it; removing it just keeps the queue counts accurate.
    const unmarked = jobs.filter((job) => !markedIds.has(job.id));
    if (unmarked.length === 0) return;
    const current = await prisma.job.findMany({
      where: { id: { in: unmarked.map((job) => job.id) } },
      select: { id: true, status: true, dispatchVersion: true },
    });
    const byId = new Map(current.map((job) => [job.id, job]));
    for (const job of unmarked) {
      const latest = byId.get(job.id);
      if (!latest || latest.status === 'CANCELLED' || latest.dispatchVersion !== job.dispatchVersion) {
        await queues.remove(job);
      }
    }
  }

  /** Enqueues jobs whose original request could not, and marks due jobs as queued. */
  async relay(): Promise<number> {
    const { prisma, queues, events, logger } = this.#deps;
    const ready = await prisma.$queryRaw<Pick<Job, keyof typeof EVENT_FIELDS>[]>`
      UPDATE "Job" SET "status" = 'QUEUED', "queuedAt" = "scheduledAt", "updatedAt" = now()
      WHERE "status" = 'SCHEDULED' AND "scheduledAt" <= now()
      RETURNING "id", "userId", "name", "type", "status", "scheduleId"`;
    ready.forEach((job) => events.job(job));

    let total = 0;
    while (queues.available) {
      const jobs = await prisma.job.findMany({
        where: { status: 'CREATED', updatedAt: { lte: new Date(Date.now() - this.#options.relayAfterMs) } },
        orderBy: { updatedAt: 'asc' },
        take: this.#options.batchSize,
      });
      await this.dispatch(jobs);
      total += jobs.length;
      if (jobs.length < this.#options.batchSize) break;
    }
    if (total > 0) logger.info({ count: total }, 'Relayed jobs to the queue');
    return total;
  }

  /**
   * Restores unfinished jobs that the queue would never deliver, for example after
   * Redis loses data. Ordinary worker crashes are not handled here: their messages
   * are still in Redis, and BullMQ redelivers them.
   */
  async reconcile(): Promise<number> {
    const { prisma, queues, logger } = this.#deps;
    const workerGoneSince = new Date(Date.now() - WORKER_OFFLINE_AFTER_MS);
    let restored = 0;
    let cursor: string | undefined;
    while (queues.available) {
      const jobs: Job[] = await prisma.job.findMany({
        where: {
          id: { gt: cursor },
          OR: [
            { status: { in: ['QUEUED', 'SCHEDULED', 'RETRYING'] } },
            {
              status: 'RUNNING',
              // Leave the job alone while a live worker may still finish it.
              executions: { none: { status: 'RUNNING', worker: { lastHeartbeatAt: { gt: workerGoneSince } } } },
            },
          ],
        },
        orderBy: { id: 'asc' },
        take: this.#options.batchSize,
      });
      const lost = await queues.undeliverable(jobs);
      // A job may finish normally during this check. The worker's conditional
      // claim then rejects the extra message.
      for (const job of lost) await queues.remove(job);
      if (lost.length > 0) await queues.add(lost);
      restored += lost.length;
      cursor = jobs.at(-1)?.id;
      if (jobs.length < this.#options.batchSize) break;
    }
    if (restored > 0) logger.warn({ count: restored }, 'Restored jobs missing from the queue');
    return restored;
  }

  /** Call when Redis reconnects, so recovery does not wait for the next interval. */
  recover(): void {
    this.#background('relay', () => this.relay());
    this.#background('reconcile', () => this.reconcile());
  }

  start(): void {
    this.#timers = [
      setInterval(() => this.#background('relay', () => this.relay()), this.#options.relayIntervalMs),
      setInterval(() => this.#background('reconcile', () => this.reconcile()), this.#options.reconcileIntervalMs),
    ];
    this.recover();
  }

  async stop(): Promise<void> {
    this.#timers.forEach((timer) => clearInterval(timer));
    await Promise.all(this.#running.values());
  }

  /** Runs a task unless its previous run is still going. A failure waits for the next interval. */
  #background(name: string, task: () => Promise<unknown>): void {
    if (this.#running.has(name) || !this.#deps.queues.available) return;
    const run = task()
      .then(() => undefined)
      .catch((err: unknown) => this.#deps.logger.error({ err, task: name }, 'Queue maintenance failed'))
      .finally(() => this.#running.delete(name));
    this.#running.set(name, run);
  }
}

/** Matches each job at the exact version that was enqueued. */
function matchVersions(jobs: readonly Job[]) {
  return [...Map.groupBy(jobs, (job) => job.dispatchVersion)].map(([dispatchVersion, group]) => ({
    dispatchVersion,
    id: { in: group.map((job) => job.id) },
  }));
}
