import { execFileSync } from 'node:child_process';
import { expect, test, type Session } from './fixtures.ts';

// These tests stop real containers, so they run only against the disposable stack.
const project = process.env.E2E_PROJECT;
test.skip(!project, 'Needs the disposable stack: npm run test:e2e');
test.describe.configure({ mode: 'serial', timeout: 120_000 });

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const containers = (service: string) =>
  docker('ps', '--quiet', '--filter', `label=com.docker.compose.project=${project}`, '--filter', `label=com.docker.compose.service=${service}`).split('\n');

async function runningJob(user: Session, name: string, durationMs: number) {
  const id = await user.createJob({ name, payload: { durationMs }, maxAttempts: 1 });
  await user.page.goto(`/jobs/${id}`);
  await expect(user.status('Running')).toBeVisible();
  await expect(user.live()).toBeVisible();
  return id;
}

test('a worker is killed in the middle of a job, and another worker finishes it', async ({ user, page }) => {
  const id = await runningJob(user, 'Survivor', 6000);
  const [first] = await user.executions(id);
  // A worker's name is the start of its container ID.
  const victim = first!.worker!.name;
  docker('kill', victim);
  try {
    await expect(page.getByRole('button', { name: /^Attempt 2 Running/ })).toBeVisible({ timeout: 30_000 });
    await expect(user.status('Completed')).toBeVisible({ timeout: 30_000 });
    const executions = await user.executions(id);
    expect(executions.map(({ status }) => status)).toEqual(['STALLED', 'COMPLETED']);
    expect(executions[1]!.worker!.name).not.toBe(victim);
  } finally {
    docker('start', victim);
  }
  await page.goto('/workers');
  await expect(page.getByRole('row', { name: new RegExp(`${victim}.*(Idle|Processing)`) })).toBeVisible({ timeout: 30_000 });
});

test('Redis restarts in the middle of a job: the job finishes, and the page returns to live updates', async ({ user, page }) => {
  const id = await runningJob(user, 'Through a Redis outage', 5000);
  const [redis] = containers('redis');
  docker('stop', redis!);
  await expect(page.getByRole('status').filter({ hasText: /^Polling$/ })).toBeVisible();
  // Accepted while the queue is down, and queued once it returns.
  const during = await user.createJob({ name: 'Created during the outage' });
  docker('start', redis!);
  await expect(user.live()).toBeVisible({ timeout: 40_000 });
  await expect(user.status('Completed')).toBeVisible({ timeout: 30_000 });
  expect((await user.executions(id)).filter(({ status }) => status === 'COMPLETED')).toHaveLength(1);
  await page.goto(`/jobs/${during}`);
  await expect(user.status('Completed')).toBeVisible({ timeout: 30_000 });
});

test('every API restarts in the middle of a job: the worker carries on, and the page catches up', async ({ user }) => {
  const id = await runningJob(user, 'Through an API restart', 5000);
  const apis = containers('api');
  expect(apis.length).toBe(2);
  docker('restart', ...apis);
  await expect(user.live()).toBeVisible({ timeout: 40_000 });
  await expect(user.status('Completed')).toBeVisible({ timeout: 30_000 });
  expect(await user.executions(id)).toMatchObject([{ status: 'COMPLETED', attemptNumber: 1 }]);
});

test('one of two APIs stops, and the other one serves everybody', async ({ user, page }) => {
  const [api] = containers('api');
  docker('stop', api!);
  try {
    for (let i = 0; i < 6; i++) expect((await page.request.get('/api/jobs')).status()).toBe(200);
    await runningJob(user, 'With one API', 1000);
    await expect(user.status('Completed')).toBeVisible();
  } finally {
    docker('start', api!);
  }
});

test('an unexpected error hides its details from the user, and an administrator can find and resolve it', async ({ user, page }, testInfo) => {
  const [postgres] = containers('postgres');
  const sql = (query: string) => docker('exec', postgres!, 'sh', '-c', 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -c "$0"', query);
  sql('ALTER TABLE "JobSchedule" RENAME TO "JobScheduleBroken"');
  try {
    const response = await page.request.get('/api/schedules');
    expect(response.status()).toBe(500);
    expect(await response.text()).not.toContain('JobSchedule');
  } finally {
    sql('ALTER TABLE "JobScheduleBroken" RENAME TO "JobSchedule"');
  }
  expect((await page.request.get('/api/schedules')).status()).toBe(200);

  sql(`UPDATE "User" SET "role" = 'ADMIN' WHERE "email" = '${user.email}'`);
  await page.goto('/errors');
  const report = page.getByRole('listitem').filter({ hasText: 'JobSchedule' }).filter({ hasText: 'api, ' }).first();
  // Reports are written every few seconds.
  await expect(async () => {
    await page.reload();
    await expect(report).toBeVisible({ timeout: 2000 });
  }).toPass();
  await report.getByText('Details').click();
  await expect(report.getByText('Error type')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('errors.png') });

  const open = await page.getByRole('button', { name: 'Resolve' }).count();
  await report.getByRole('button', { name: 'Resolve' }).click();
  await expect(page.getByRole('button', { name: 'Resolve' })).toHaveCount(open - 1);
  await page.getByRole('tab', { name: 'Resolved' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'JobSchedule' }).first()).toBeVisible();
});
