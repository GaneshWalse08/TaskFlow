import { writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import type { PrismaClient, WorkerStatus } from '@taskflow/database';
import { WORKER_HEARTBEAT_INTERVAL_MS, WORKER_OFFLINE_AFTER_MS, WORKER_UNHEALTHY_AFTER_MS, workerHeartbeatKey } from '@taskflow/shared';
import type { Logger } from '@taskflow/shared/node';
import type { Redis } from 'ioredis';

interface HeartbeatDeps {
  prisma: PrismaClient;
  redis: Redis;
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

  /** Records activity. The next heartbeat reports it, so busy workers do not write on every job. */
  activity(): void {
    this.#lastActivityAt = new Date();
  }

  stopping(): void {
    this.#phase = 'STOPPING';
    this.#beat();
  }

  async stop(): Promise<void> {
    clearInterval(this.#timer);
    // A late heartbeat must not overwrite the final status.
    await this.#lastBeat;
    const { prisma, redis, workerId } = this.#deps;
    const now = new Date();
    await Promise.allSettled([
      prisma.worker.update({ where: { id: workerId }, data: { status: 'OFFLINE', stoppedAt: now, lastHeartbeatAt: now } }),
      redis.del(workerHeartbeatKey(workerId)),
    ]);
  }

  get #status(): WorkerStatus {
    if (this.#phase !== 'RUNNING') return this.#phase;
    return this.#deps.activeCount() > 0 ? 'PROCESSING' : 'IDLE';
  }

  #beat(): void {
    this.#lastBeat = this.#lastBeat.then(() => this.#report());
  }

  async #report(): Promise<void> {
    const { prisma, redis, logger, workerId, file } = this.#deps;
    const now = new Date();
    const data = { status: this.#status, lastHeartbeatAt: now, lastActivityAt: this.#lastActivityAt };
    const results = await Promise.allSettled([
      prisma.worker.update({ where: { id: workerId }, data }),
      redis.set(workerHeartbeatKey(workerId), now.toISOString(), 'PX', WORKER_UNHEALTHY_AFTER_MS),
      // A worker that died cannot say so itself, so the others record it.
      prisma.worker.updateMany({
        where: { status: { not: 'OFFLINE' }, lastHeartbeatAt: { lt: new Date(now.getTime() - WORKER_OFFLINE_AFTER_MS) } },
        data: { status: 'OFFLINE' },
      }),
      file ? writeFile(file, '') : undefined,
    ]);
    const failure = results.find((result) => result.status === 'rejected');
    if (failure && this.#healthy) logger.warn({ err: failure.reason }, 'Heartbeat could not be recorded everywhere');
    this.#healthy = !failure;
  }
}
