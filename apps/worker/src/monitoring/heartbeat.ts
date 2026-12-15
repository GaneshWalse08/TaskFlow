import { writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import type { PrismaClient, WorkerStatus } from '@taskflow/database';
import { WORKER_HEARTBEAT_INTERVAL_MS, WORKER_OFFLINE_AFTER_MS, WORKER_UNHEALTHY_AFTER_MS, workerHeartbeatKey } from '@taskflow/shared';
import type { EventPublisher } from '@taskflow/queue';
import type { Logger } from '@taskflow/shared/node';
import type { Redis } from 'ioredis';

const MIN_BEAT_GAP_MS = 1000;

interface HeartbeatDeps {
  prisma: PrismaClient;
  redis: Redis;
  events: EventPublisher;
  logger: Logger;
  workerId: string;
  activeCount: () => number;
  file?: string;
}

/**
 * Registers this process and keeps reporting that it is alive, to PostgreSQL and
 * to an expiring Redis key. With two channels, an outage of one does not make
 * every worker look dead.
 */
export class Heartbeat {
  readonly #deps: HeartbeatDeps;
  #timer: NodeJS.Timeout | undefined;
  #phase: 'STARTING' | 'RUNNING' | 'STOPPING' = 'STARTING';
  #lastActivityAt: Date | undefined;
  #healthy = true;
  #reportedStatus: WorkerStatus | undefined;
  #earlyBeat: NodeJS.Timeout | undefined;
  #lastBeat: Promise<void> = Promise.resolve();

  constructor(deps: HeartbeatDeps) {
    this.#deps = deps;
  }

  async register(name: string, concurrency: number): Promise<void> {
    const { prisma, workerId } = this.#deps;
    await prisma.worker.create({ data: { id: workerId, name, hostname: hostname(), processId: process.pid, concurrency } });
  }

  start(): void {
    this.#phase = 'RUNNING';
    this.#timer = setInterval(() => this.#beat(), WORKER_HEARTBEAT_INTERVAL_MS);
    this.#beat();
  }

  /**
   * Records activity. If it changes the status, a heartbeat is sent early, but at
   * most once a second, so busy workers do not write on every job.
   */
  activity(): void {
    this.#lastActivityAt = new Date();
    if (this.#phase !== 'RUNNING' || this.#status === this.#reportedStatus) return;
    this.#earlyBeat ??= setTimeout(() => {
      this.#earlyBeat = undefined;
      if (this.#status !== this.#reportedStatus) this.#beat();
    }, MIN_BEAT_GAP_MS);
  }

  stopping(): void {
    this.#phase = 'STOPPING';
    this.#beat();
  }

  async stop(): Promise<void> {
    clearInterval(this.#timer);
    clearTimeout(this.#earlyBeat);
    // A late heartbeat must not overwrite the final status.
    await this.#lastBeat;
    const { prisma, redis, events, workerId } = this.#deps;
    const now = new Date();
    await Promise.allSettled([
      prisma.worker.update({ where: { id: workerId }, data: { status: 'OFFLINE', stoppedAt: now, lastHeartbeatAt: now } }),
      redis.del(workerHeartbeatKey(workerId)),
    ]);
    events.publish({ kind: 'worker', event: { workerId, status: 'OFFLINE' } });
  }

  get #status(): WorkerStatus {
    if (this.#phase !== 'RUNNING') return this.#phase;
    return this.#deps.activeCount() > 0 ? 'PROCESSING' : 'IDLE';
  }

  #beat(): void {
    this.#lastBeat = this.#lastBeat.then(() => this.#report());
  }

  async #report(): Promise<void> {
    const { prisma, redis, events, logger, workerId, file } = this.#deps;
    const now = new Date();
    const status = this.#status;
    const data = { status, lastHeartbeatAt: now, lastActivityAt: this.#lastActivityAt };
    const results = await Promise.allSettled([
      prisma.worker.update({ where: { id: workerId }, data }),
      redis.set(workerHeartbeatKey(workerId), now.toISOString(), 'PX', WORKER_UNHEALTHY_AFTER_MS),
      // A worker that died cannot say so itself, so the others record it.
      prisma.worker.updateManyAndReturn({
        where: { status: { not: 'OFFLINE' }, lastHeartbeatAt: { lt: new Date(now.getTime() - WORKER_OFFLINE_AFTER_MS) } },
        data: { status: 'OFFLINE' },
        select: { id: true },
      }),
      file ? writeFile(file, '') : undefined,
    ]);
    const [recorded, , lost] = results;
    if (recorded.status === 'fulfilled' && status !== this.#reportedStatus) {
      this.#reportedStatus = status;
      events.publish({ kind: 'worker', event: { workerId, status } });
    }
    if (lost.status === 'fulfilled') {
      for (const { id } of lost.value) events.publish({ kind: 'worker', event: { workerId: id, status: 'OFFLINE' } });
    }
    const failure = results.find((result) => result.status === 'rejected');
    if (failure && this.#healthy) logger.warn({ err: failure.reason }, 'Heartbeat could not be recorded everywhere');
    this.#healthy = !failure;
  }
}
