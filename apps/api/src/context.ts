import type { PrismaClient } from '@taskflow/database';
import type { Dispatcher, EventPublisher, JobQueues } from '@taskflow/queue';
import type { Logger } from '@taskflow/shared/node';
import type { Redis } from 'ioredis';
import type { ApiConfig } from './config/env.ts';

/** Dependencies are passed in explicitly so tests can build isolated API instances. */
export interface AppContext {
  config: ApiConfig;
  prisma: PrismaClient;
  redis: Redis;
  queues: JobQueues;
  dispatcher: Dispatcher;
  events: EventPublisher;
  logger: Logger;
}
