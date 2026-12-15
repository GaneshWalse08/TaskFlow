import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/client.ts';

export * from './artifacts.ts';
export * from './error-recorder.ts';
export * from './generated/client.ts';

export function createPrismaClient(connectionString: string, { maxConnections = 10 } = {}): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString, max: maxConnections, connectionTimeoutMillis: 5000 }),
  });
}
