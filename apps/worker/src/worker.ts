import { createLogger, loadDotEnv } from '@taskflow/shared/node';
import { loadWorkerConfig } from './config/env.ts';
import { WorkerRuntime } from './runtime.ts';

loadDotEnv();
const config = loadWorkerConfig();
const logger = createLogger({ service: 'worker', level: config.LOG_LEVEL, pretty: config.NODE_ENV === 'development' });
const runtime = new WorkerRuntime(config, logger);

const shutdown = (signal: string) => {
  logger.info({ signal }, 'Shutdown requested');
  void runtime.stop().then(() => process.exit(0));
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

try {
  await runtime.start();
} catch (err) {
  logger.fatal({ err }, 'Worker could not start');
  process.exit(1);
}
