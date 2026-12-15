import type { PrismaClient } from '@taskflow/database';
import { QUEUE_NAMES, type JobQueues } from '@taskflow/queue';
import type { Logger } from '@taskflow/shared/node';

const CHECK_INTERVAL_MS = 10_000;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 3600 * 1000;
/** Slightly more than the longest period that analytics can show. */
const KEEP_SNAPSHOTS_MS = 32 * DAY_MS;
const KEEP_ERRORS_MS = 90 * DAY_MS;

interface SamplerDeps {
  prisma: PrismaClient;
  queues: JobQueues;
  logger: Logger;
}

/**
 * Records how full each queue is, once a minute. Every API process runs this, and
 * the table's key lets only the first of them store a given minute. A minute when
 * Redis or PostgreSQL was down has no row, and charts show it as a gap.
 */
export class QueueSampler {
  readonly #deps: SamplerDeps;
  #timer: NodeJS.Timeout | undefined;
  #running: Promise<void> | undefined;
  #lastMinute = 0;
  #lastCleanup = 0;

  constructor(deps: SamplerDeps) {
    this.#deps = deps;
  }

  async tick(now = Date.now()): Promise<void> {
    const { prisma, queues } = this.#deps;
    const minute = Math.floor(now / MINUTE_MS) * MINUTE_MS;
    if (minute === this.#lastMinute || !queues.available) return;
    const stats = await Promise.all(QUEUE_NAMES.map((name) => queues.stats(name)));
    await prisma.queueSnapshot.createMany({
      data: stats.map(({ name, counts: { waiting, active, delayed } }) => ({
        queue: name, sampledAt: new Date(minute), waiting, active, delayed,
      })),
      skipDuplicates: true,
    });
    this.#lastMinute = minute;

    if (now - this.#lastCleanup < DAY_MS / 24) return;
    await prisma.queueSnapshot.deleteMany({ where: { sampledAt: { lt: new Date(now - KEEP_SNAPSHOTS_MS) } } });
    await prisma.errorReport.deleteMany({ where: { lastSeenAt: { lt: new Date(now - KEEP_ERRORS_MS) } } });
    this.#lastCleanup = now;
  }

  start(): void {
    const run = () => {
      this.#running ??= this.tick()
        .catch((err: unknown) => this.#deps.logger.warn({ err }, 'Queue depth not recorded'))
        .finally(() => (this.#running = undefined));
    };
    this.#timer = setInterval(run, CHECK_INTERVAL_MS);
    run();
  }

  async stop(): Promise<void> {
    clearInterval(this.#timer);
    await this.#running;
  }
}
