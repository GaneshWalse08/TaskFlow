import { randomUUID } from 'node:crypto';
import { createPrismaClient, type PrismaClient } from '@taskflow/database';
import { EventPublisher, QUEUE_NAMES, type QueueMessage, type QueueName } from '@taskflow/queue';
import type { Logger } from '@taskflow/shared/node';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { WorkerConfig } from './config/env.ts';
import { ExecutionStore } from './engine/execution-store.ts';
import { JobProcessor } from './engine/processor.ts';
import { StartLimiter } from './engine/start-limiter.ts';
import type { JobHandlers } from './engine/types.ts';
import { createHandlers } from './handlers/index.ts';
import { Heartbeat } from './monitoring/heartbeat.ts';

/** Time allowed for interrupted jobs to be handed back once the grace period is over. */
const HAND_BACK_MS = 5000;

interface RuntimeOptions {
  /** Replaces the standard handlers. Used by tests. */
  handlers?: (prisma: PrismaClient) => JobHandlers;
}

/** One worker process: a BullMQ consumer for each queue, sharing one identity and heartbeat. */
export class WorkerRuntime {
  readonly id = randomUUID();
  readonly #config: WorkerConfig;
  readonly #logger: Logger;
  readonly #prisma: PrismaClient;
  readonly #redis: Redis;
  readonly #processor: JobProcessor;
  readonly #heartbeat: Heartbeat;
  #consumers: Worker<QueueMessage>[] = [];
  #stopped: Promise<void> | undefined;

  constructor(config: WorkerConfig, logger: Logger, { handlers = createHandlers }: RuntimeOptions = {}) {
    this.#config = config;
    this.#logger = logger.child({ workerId: this.id });
    const concurrency = config.WORKER_PRIORITY_CONCURRENCY + config.WORKER_STANDARD_CONCURRENCY;
    this.#prisma = createPrismaClient(config.DATABASE_URL, { maxConnections: concurrency + 3 });
    // BullMQ requires unlimited retries on consumer connections: they wait for Redis to return.
    this.#redis = new Redis(config.REDIS_URL, {
      maxRetriesPerRequest: null,
      retryStrategy: (attempt) => Math.min(attempt * 200, 5000),
    });
    this.#logConnectionChanges();

    const events = new EventPublisher(this.#redis, this.#logger, { prefix: config.QUEUE_PREFIX });
    const limits = { HTTP_REQUEST: config.HTTP_JOBS_PER_MINUTE, EMAIL_SIMULATION: config.EMAIL_JOBS_PER_MINUTE };
    this.#processor = new JobProcessor({
      workerId: this.id,
      prisma: this.#prisma,
      store: new ExecutionStore(this.#prisma, events, config.MAX_STORAGE_BYTES_PER_USER),
      limiter: new StartLimiter(this.#redis, limits, config.QUEUE_PREFIX),
      handlers: handlers(this.#prisma),
      logger: this.#logger,
      onActivity: () => this.#heartbeat.activity(),
    });
    this.#heartbeat = new Heartbeat({
      prisma: this.#prisma,
      redis: this.#redis,
      events,
      logger: this.#logger,
      workerId: this.id,
      activeCount: () => this.#processor.activeCount,
      file: config.HEARTBEAT_FILE,
    });
  }

  async start(): Promise<void> {
    const { WORKER_NAME, WORKER_LOCK_MS, WORKER_PRIORITY_CONCURRENCY, WORKER_STANDARD_CONCURRENCY, QUEUE_PREFIX } = this.#config;
    const concurrency: Record<QueueName, number> = {
      'jobs-priority': WORKER_PRIORITY_CONCURRENCY,
      'jobs-standard': WORKER_STANDARD_CONCURRENCY,
    };
    await this.#heartbeat.register(WORKER_NAME, WORKER_PRIORITY_CONCURRENCY + WORKER_STANDARD_CONCURRENCY);

    this.#consumers = QUEUE_NAMES.map((name) => {
      const consumer = new Worker<QueueMessage>(name, (job, token) => this.#processor.process(job, token), {
        connection: this.#redis,
        prefix: QUEUE_PREFIX,
        name: WORKER_NAME,
        concurrency: concurrency[name],
        lockDuration: WORKER_LOCK_MS,
        stalledInterval: WORKER_LOCK_MS / 2,
        // ExecutionStore enforces the stall limit, so that PostgreSQL records it.
        maxStalledCount: 1000,
      });
      consumer.on('stalled', (messageId) => this.#logger.warn({ messageId, queue: name }, 'Recovered a job whose worker was lost'));
      consumer.on('lockRenewalFailed', (messageIds) => this.#processor.abandon(messageIds));
      consumer.on('error', (err) => this.#logger.debug({ err, queue: name }, 'Queue consumer error'));
      return consumer;
    });
    this.#heartbeat.start();
    this.#logger.info({ name: WORKER_NAME, concurrency }, 'Worker started');
  }

  /**
   * Stops taking jobs, lets current ones finish within the grace period, then
   * returns the rest to the queue. Safe to call more than once.
   */
  stop(): Promise<void> {
    this.#stopped ??= this.#stop();
    return this.#stopped;
  }

  async #stop(): Promise<void> {
    this.#logger.info({ active: this.#processor.activeCount }, 'Worker stopping');
    this.#heartbeat.stopping();
    const drained = Promise.all(this.#consumers.map((consumer) => consumer.close()));
    if (!(await finishesWithin(drained, this.#config.WORKER_SHUTDOWN_GRACE_MS))) {
      this.#logger.warn({ active: this.#processor.activeCount }, 'Grace period over; returning unfinished jobs to the queue');
      this.#processor.interruptAll();
      if (!(await finishesWithin(drained, HAND_BACK_MS))) {
        // Their locks will expire, and another worker will recover them as stalled.
        this.#logger.error('Some jobs could not be handed back');
      }
    }
    await this.#heartbeat.stop();
    await this.#prisma.$disconnect();
    this.#redis.disconnect();
    this.#logger.info('Worker stopped');
  }

  #logConnectionChanges(): void {
    let down = false;
    this.#redis.on('ready', () => {
      down = false;
      this.#logger.info('Redis connected');
    });
    this.#redis.on('error', (err: Error) => {
      if (!down) this.#logger.error({ err }, 'Redis unavailable; reconnecting');
      down = true;
    });
  }
}

async function finishesWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([work.then(() => true), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
