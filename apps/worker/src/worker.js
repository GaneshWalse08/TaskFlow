import { createPrismaClient, ErrorRecorder } from '@taskflow/database';
import { createLogger, loadDotEnv } from '@taskflow/shared/node';
import { loadWorkerConfig } from './config/env.js';
import { WorkerRuntime } from './runtime.js';

const FLUSH_TIMEOUT_MS = 2000;

loadDotEnv();
const config = loadWorkerConfig();
// A connection of its own, so errors can be recorded when the worker's pool is the problem.
const errorStore = createPrismaClient(config.DATABASE_URL, { maxConnections: 1, connectTimeoutMs: config.DATABASE_CONNECT_TIMEOUT_MS });
const errors = new ErrorRecorder(errorStore);
const logger = createLogger({
  service: 'worker', level: config.LOG_LEVEL, pretty: config.NODE_ENV === 'development', onError: errors.record,
});
const runtime = new WorkerRuntime(config, logger);

/** Saves waiting error reports first, but never lets that hold up the exit for long. */
const exit = (code) => {
  setTimeout(() => process.exit(code), FLUSH_TIMEOUT_MS).unref();
  void errors.stop().finally(() => process.exit(code));
};
process.on('uncaughtException', (err) => {
  // The process is in an unknown state. Its jobs are recovered by other workers.
  logger.fatal({ err }, 'Uncaught error; exiting');
  exit(1);
});

const shutdown = (signal) => {
  logger.info({ signal }, 'Shutdown requested');
  void runtime.stop().then(() => exit(0));
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

try {
  await runtime.start();
} catch (err) {
  logger.fatal({ err }, 'Worker could not start');
  exit(1);
}
