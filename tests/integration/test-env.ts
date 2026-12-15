import { loadDotEnv } from '@taskflow/shared/node';

/**
 * Integration tests use their own database and Redis index on the local servers,
 * so they never touch development data.
 */
export function testUrls(): { adminUrl: string; databaseUrl: string; databaseName: string; redisUrl: string } {
  loadDotEnv();
  const { DATABASE_URL, REDIS_URL } = process.env;
  if (!DATABASE_URL || !REDIS_URL) throw new Error('Run `npm run setup` and `npm run infra` before the integration tests');
  const database = new URL(DATABASE_URL);
  const databaseName = `${database.pathname.slice(1)}_test`;
  database.pathname = `/${databaseName}`;
  const redis = new URL(REDIS_URL);
  redis.pathname = '/15';
  return { adminUrl: DATABASE_URL, databaseUrl: database.href, databaseName, redisUrl: redis.href };
}
