// Takes the screenshots in docs/images from a disposable stack filled with demo jobs.
// Takes about 5 minutes, because the charts need a few minutes of real activity.
//
// Usage: npm run screenshots
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, type Page } from '@playwright/test';
import pg from 'pg';
import { createDemoData } from './demo-data.ts';
import { Stack } from './stack.ts';

const ACTIVITY_MINUTES = 4;
const image = (name: string) => `docs/images/${name}.png`;

const stack = new Stack({
  project: 'taskflow-shots',
  ports: { web: 8093, postgres: 5493, redis: 6493 },
  env: { ENVIRONMENT_NAME: 'demo', RATE_LIMIT_API_PER_MINUTE: '100000' },
});

async function shoot(page: Page, path: string, name: string) {
  await page.goto(path);
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.getByRole('status').filter({ hasText: /^Live$/ }).waitFor();
  await page.getByRole('status', { name: 'Loading' }).first().waitFor({ state: 'detached' });
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.screenshot({ path: image(name) });
  console.log(`  ${name}`);
}

const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined) });
try {
  console.log('Building and starting the demo stack...');
  stack.up({ workers: 3, build: true });
  const { email, password, createJob } = await createDemoData(stack.baseUrl);

  console.log(`Running jobs for ${ACTIVITY_MINUTES} minutes...`);
  const end = Date.now() + ACTIVITY_MINUTES * 60_000;
  for (let i = 1; Date.now() < end; i++) {
    const burst = 8 + ((i * 7) % 20);
    for (let j = 0; j < burst; j++) {
      await createJob(`Order sync ${i}-${j + 1}`, 'DEMO_TASK', { durationMs: 600 + ((i + j) % 6) * 500, failAttempts: (i * j) % 17 === 16 ? 1 : 0 });
    }
    await createJob(`Invoice ${i}`, 'PDF_REPORT', { title: `Invoice ${i}`, sections: [{ heading: 'Items', body: 'One line for every item. '.repeat(40) }] }, { priority: 'HIGH' });
    await sleep(6000);
  }

  const db = new pg.Client({ connectionString: stack.databaseUrl });
  await db.connect();
  const find = async (name: string) => (await db.query<{ id: string }>('SELECT "id" FROM "Job" WHERE "name" = $1', [name])).rows[0]!.id;
  const [csv, flaky] = [await find('Monthly sales totals'), await find('Flaky import')];
  await db.end();

  const context = await browser.newContext({ baseURL: stack.baseUrl, viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Kolkata' });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByRole('heading', { name: 'Overview' }).waitFor();

  // Keeps workers busy while the pictures are taken.
  await Promise.all(Array.from({ length: 40 }, (_, i) => createJob(`Order sync final-${i + 1}`, 'DEMO_TASK', { durationMs: 4000 })));
  await shoot(page, '/', 'overview');
  await shoot(page, '/workers', 'workers');
  await shoot(page, '/queues', 'queues');
  await shoot(page, '/jobs', 'jobs');
  await shoot(page, `/jobs/${flaky}`, 'job-retries');
  await shoot(page, `/jobs/${csv}`, 'job-result');
  await shoot(page, '/schedules', 'schedules');
  await shoot(page, '/history', 'history');
  await page.setViewportSize({ width: 1440, height: 1250 });
  await shoot(page, '/analytics?range=1h', 'analytics');
  await shoot(page, '/analytics?scope=platform&range=1h', 'analytics-platform');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/jobs/new?type=CSV_PROCESSING&mode=recurring');
  await page.getByLabel('Job name').fill('Daily sales totals');
  await page.getByLabel('CSV text').fill('region,revenue\nnorth,120\nsouth,95');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByText('Next runs').waitFor();
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: image('create-schedule') });
  await page.setViewportSize({ width: 390, height: 844 });
  await shoot(page, '/', 'mobile');
} finally {
  await browser.close();
  stack.down();
}
