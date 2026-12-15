import { execSync } from 'node:child_process';
import pg from 'pg';
import { testUrls } from './test-env.ts';

/** Creates the test database if needed and applies the real migrations to it. */
export default async function setup(): Promise<void> {
  const { adminUrl, databaseUrl, databaseName } = testUrls();
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [databaseName]);
    if (!rowCount) await client.query(`CREATE DATABASE ${client.escapeIdentifier(databaseName)}`);
  } finally {
    await client.end();
  }
  execSync('npm run migrate:deploy -w @taskflow/database', {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
    timeout: 60_000,
  });

  // Start every run empty, so results do not depend on earlier runs.
  const testClient = new pg.Client({ connectionString: databaseUrl });
  await testClient.connect();
  await testClient.query('TRUNCATE "User", "AuditLog" CASCADE');
  await testClient.end();
}
