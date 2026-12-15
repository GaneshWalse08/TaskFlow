import { expect, register, test } from './fixtures.js';

test('someone who is not signed in is sent to the sign-in page, and the API refuses them', async ({ page }) => {
  for (const path of ['/', '/jobs', '/settings']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login$/);
  }
  for (const path of ['/api/jobs', '/api/analytics/jobs', '/api/workers', '/api/queues']) {
    expect((await page.request.get(path)).status(), path).toBe(401);
  }
});

test('a user cannot see or change the jobs of another user', async ({ user, page, browser }) => {
  const id = await user.createJob({ name: 'Private plans', scheduledAt: new Date(Date.now() + 3_600_000).toISOString() });
  const context = await browser.newContext();
  const other = await register(await context.newPage());

  await other.page.goto(`/jobs/${id}`);
  await expect(other.page.getByText('This could not be loaded')).toBeVisible();
  await expect(other.page.getByText('Private plans')).toHaveCount(0);
  await other.page.goto('/jobs');
  await expect(other.page.getByText('No jobs yet')).toBeVisible();
  expect((await other.page.request.post(`/api/jobs/${id}/cancel`)).status()).toBe(404);
  expect((await other.page.request.get(`/api/jobs/${id}/executions`)).status()).toBe(404);

  await page.goto(`/jobs/${id}`);
  await expect(user.status('Scheduled')).toBeVisible();
  await context.close();
});

test('administrator pages are closed to ordinary users', async ({ user, page }) => {
  await expect(page.getByRole('link', { name: 'Errors' })).toHaveCount(0);
  await page.goto('/errors');
  await expect(page.getByText('For administrators')).toBeVisible();
  await page.goto('/queues');
  await expect(page.getByRole('heading', { name: 'Standard queue' })).toBeVisible();
  await expect(page.getByText('Visible to administrators')).toHaveCount(0);
  for (const path of ['/api/errors', '/api/queues/jobs-standard/jobs']) {
    expect((await user.page.request.get(path)).status(), path).toBe(403);
  }
});

test('the pages fit a phone', async ({ user, page }) => {
  await user.createJob({ name: 'A job with quite a long name, as people do write them' });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/', '/jobs', '/jobs/new', '/schedules', '/workers', '/queues', '/history', '/analytics', '/analytics?scope=platform', '/settings']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
    expect(await page.evaluate('document.documentElement.scrollWidth'), path).toBeLessThanOrEqual(390);
  }
});
