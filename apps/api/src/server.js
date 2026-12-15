import { createPrismaClient, ErrorRecorder } from '@taskflow/database';
import { Dispatcher, EventPublisher, JobQueues, Scheduler } from '@taskflow/queue';
import { createLogger, loadDotEnv } from '@taskflow/shared/node';
import { createApp } from './app.js';
import { loadConfig } from './config/env.js';
import { createRedis } from './config/redis.js';
import { QueueSampler } from './monitoring/queue-sampler.js';
import { startRealtime } from './realtime/socket-server.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;
const FATAL_FLUSH_MS = 2000;

loadDotEnv();
const config = loadConfig();
const prisma = createPrismaClient(config.DATABASE_URL, {
  maxConnections: config.DATABASE_POOL_SIZE, connectTimeoutMs: config.DATABASE_CONNECT_TIMEOUT_MS,
});
const errors = new ErrorRecorder(prisma);
const logger = createLogger({
  service: 'api', level: config.LOG_LEVEL, pretty: config.NODE_ENV === 'development', onError: errors.record,
});
process.on('uncaughtException', (err) => {
  // The process is in an unknown state. Docker starts a new one.
  logger.fatal({ err }, 'Uncaught error; exiting');
  setTimeout(() => process.exit(1), FATAL_FLUSH_MS).unref();
  void errors.flush().finally(() => process.exit(1));
});
const redis = createRedis(config.REDIS_URL, logger);

const queues = new JobQueues(redis, { prefix: config.QUEUE_PREFIX });
const events = new EventPublisher(redis, logger, { prefix: config.QUEUE_PREFIX });
const dispatcher = new Dispatcher({ prisma, queues, events, logger });
redis.on('ready', () => dispatcher.recover());
dispatcher.start();
const scheduler = new Scheduler(
  { prisma, dispatcher, events, logger },
  { intervalMs: config.SCHEDULER_INTERVAL_MS, maxPendingPerUser: config.MAX_PENDING_JOBS_PER_USER, maxPendingTotal: config.MAX_PENDING_JOBS_TOTAL },
);
scheduler.start();
const sampler = new QueueSampler({ prisma, queues, logger });
sampler.start();

const ctx = { config, prisma, redis, queues, dispatcher, events, logger };
const server = createApp(ctx).listen(config.API_PORT, (err) => {
  if (err) {
    logger.fatal({ err }, 'API could not start');
    process.exit(1);
  }
  logger.info({ port: config.API_PORT }, 'API listening');
});

const realtime = startRealtime(server, ctx);

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'Shutting down');
  setTimeout(() => {
    logger.error('Shutdown timed out; exiting');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  // Let requests in progress finish before closing what they depend on.
  await realtime.stop();
  await scheduler.stop();
  await sampler.stop();
  await dispatcher.stop();
  await errors.stop();
  await prisma.$disconnect();
  redis.disconnect();
  logger.info('Shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
