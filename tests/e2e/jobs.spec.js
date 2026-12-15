import { expect, PASSWORD, register, test } from './fixtures.js';

test('the whole journey: register, log in, create a job, watch it run, find it in history and analytics', async ({ page }) => {
  const { email } = await register(page);
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('menuitem', { name: 'Log out' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Create job' }).click();
  await page.getByRole('radio', { name: /CSV processing/ }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Job name').fill('Monthly sales');
  await page.getByLabel('CSV text').fill('region,total\nnorth,10\nsouth,32');
  await page.getByLabel(/Columns to summarise/).fill('total');
  for (const button of ['Continue', 'Continue', 'Continue', 'Create job']) await page.getByRole('button', { name: button }).click();

  // The job page opened before the job finished, and is not reloaded.
  await expect(page.getByRole('heading', { name: 'Monthly sales' })).toBeVisible();
  await expect(page.getByText('"sum": 42')).toBeVisible();
  await expect(page.getByText('Attempt 1 completed')).toBeVisible();
  await expect(page.getByText('Processed 2 rows')).toBeVisible();

  const menu = page.getByRole('navigation', { name: 'Main' });
  await menu.getByRole('link', { name: 'Execution history' }).click();
  await expect(page.getByRole('row', { name: /Monthly sales.*Completed/ })).toBeVisible();
  await menu.getByRole('link', { name: 'Analytics' }).click();
  await expect(page.getByRole('row', { name: /CSV processing 1 0 100%/ })).toBeVisible();
  await menu.getByRole('link', { name: 'Overview' }).click();
  await expect(page.getByRole('link', { name: /Completed 1/ })).toBeVisible();
});

test('a job moves through its statuses on screen, retries by itself, and can be run again', async ({ user, page }) => {
  // Longer than the pauses between refreshes, so that every status can be seen.
  const id = await user.createJob({
    name: 'Unreliable', payload: { durationMs: 3000, failAttempts: 9 }, maxAttempts: 2, backoffType: 'FIXED', backoffDelayMs: 4000,
  });
  await page.goto(`/jobs/${id}`);
  await expect(user.status('Running')).toBeVisible();
  await expect(user.status('Retrying')).toBeVisible();
  await expect(user.status('Failed')).toBeVisible();
  await expect(page.getByText('DEMO_FAILURE')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Attempt 2/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Notifications, 1 new' })).toBeVisible();

  await page.getByRole('button', { name: 'Run again' }).click();
  await expect(page.getByRole('button', { name: /^Run 2, attempt 1/ })).toBeVisible();
  expect(await user.executions(id)).toHaveLength(3);
});

test('a delayed job waits for its time', async ({ user, page }) => {
  const runAt = new Date(Date.now() + 6000);
  const id = await user.createJob({ name: 'Later', scheduledAt: runAt.toISOString() });
  await page.goto(`/jobs/${id}`);
  await expect(user.status('Scheduled')).toBeVisible();
  await expect(user.status('Completed')).toBeVisible();
  const [execution] = (await (await page.request.get(`/api/jobs/${id}/executions`)).json()).data;
  expect(Date.parse(execution.startedAt)).toBeGreaterThanOrEqual(runAt.getTime());
});

test('a delayed job can be cancelled', async ({ user, page }) => {
  const id = await user.createJob({ name: 'Never', scheduledAt: new Date(Date.now() + 3_600_000).toISOString() });
  await page.goto(`/jobs/${id}`);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Cancel job' }).click();
  await expect(user.status('Cancelled')).toBeVisible();
  await expect(page.getByText('The job was cancelled before it started.')).toBeVisible();
});

test('a recurring schedule creates a job by itself', async ({ user: { page } }) => {
  // The shortest schedule is once a minute.
  test.setTimeout(120_000);
  await page.goto('/jobs/new?type=DEMO_TASK&mode=recurring');
  await page.getByLabel('Job name').fill('Heartbeat');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Repeat').click();
  await page.getByRole('option', { name: 'Custom (cron)' }).click();
  await page.getByLabel('Cron expression').fill('nonsense');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Fix the marked fields to continue')).toBeVisible();
  await page.getByLabel('Cron expression').fill('* * * * *');
  for (const button of ['Continue', 'Continue', 'Create schedule']) await page.getByRole('button', { name: button }).click();

  await expect(page.getByRole('heading', { name: 'Heartbeat' })).toBeVisible();
  await page.goto('/jobs');
  await expect(page.getByRole('row', { name: /Heartbeat.*Completed/ })).toBeVisible({ timeout: 75_000 });

  const [schedule] = (await (await page.request.get('/api/schedules')).json()).data;
  await page.goto(`/schedules/${schedule.id}`);
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByText('None while paused.')).toBeVisible();
});

test('the analytics filters change the figures', async ({ user, page }) => {
  await user.createJob({ name: 'Plain', priority: 'LOW' });
  const id = await user.createJob({ name: 'Broken', payload: { failPermanently: true }, priority: 'HIGH' });
  await page.goto(`/jobs/${id}`);
  await expect(user.status('Failed')).toBeVisible();

  await page.goto('/analytics');
  const row = page.getByRole('row', { name: /Demonstration task/ });
  await expect(row).toContainText('50%');
  await page.getByLabel('Priority').click();
  await page.getByRole('option', { name: 'High' }).click();
  await expect(row).toContainText('0%');
  await expect(page.getByText('DEMO_PERMANENT_FAILURE')).toBeVisible();
  await page.getByLabel('Type').click();
  await page.getByRole('option', { name: 'PDF report' }).click();
  await expect(page.getByText('No attempts finished in this period').first()).toBeVisible();

  await page.getByRole('tab', { name: 'Platform' }).click();
  await expect(page.getByRole('heading', { name: 'Worker activity' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Queue backlog' })).toBeVisible();
});
