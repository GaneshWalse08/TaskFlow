import { createPrismaClient } from '@taskflow/database';
import { Dispatcher, JobQueues } from '@taskflow/queue';
import { createLogger, loadDotEnv } from '@taskflow/shared/node';
import { createApp } from './app.ts';
import { loadConfig } from './config/env.ts';
import { createRedis } from './config/redis.ts';

const SHUTDOWN_TIMEOUT_MS = 10_000;

loadDotEnv();
const config = loadConfig();
const logger = createLogger({ service: 'api', level: config.LOG_LEVEL, pretty: config.NODE_ENV === 'development' });
const prisma = createPrismaClient(config.DATABASE_URL);
const redis = createRedis(config.REDIS_URL, logger);

const queues = new JobQueues(redis, { prefix: config.QUEUE_PREFIX });
const dispatcher = new Dispatcher({ prisma, queues, logger });
redis.on('ready', () => dispatcher.recover());
dispatcher.start();

const server = createApp({ config, prisma, redis, queues, dispatcher, logger }).listen(config.API_PORT, (err) => {
  if (err) {
    logger.fatal({ err }, 'API could not start');
    process.exit(1);
  }
  logger.info({ port: config.API_PORT }, 'API listening');
});

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'Shutting down');
  setTimeout(() => {
    logger.error('Shutdown timed out; exiting');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  // Let requests in progress finish before closing what they depend on.
  await new Promise((resolve) => server.close(resolve));
  await dispatcher.stop();
  await prisma.$disconnect();
  redis.disconnect();
  logger.info('Shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
