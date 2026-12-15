import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.js';

export * from './artifacts.js';
export * from './error-recorder.js';
export * from './generated/client.js';

export function createPrismaClient(connectionString, { maxConnections = 10, connectTimeoutMs = 5000 } = {}) {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString, max: maxConnections, connectionTimeoutMillis: connectTimeoutMs }),
  });
}
