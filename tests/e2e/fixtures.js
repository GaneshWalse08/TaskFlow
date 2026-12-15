import { randomUUID } from 'node:crypto';
import { test as base, expect } from '@playwright/test';

export const PASSWORD = 'correct-horse-battery';
export { expect };

/** The app and the API, as one signed-in person uses them. */
export class Session {
  page;
  email;

  constructor(page, email) {
    this.page = page;
    this.email = email;
  }

  /** Creates a job through the API, for tests that are not about the form. */
  async createJob(job) {
    const response = await this.page.request.post('/api/jobs', { data: { type: 'DEMO_TASK', payload: {}, ...job } });
    expect(response.status()).toBe(201);
    return (await response.json()).data.id;
  }

  async executions(jobId) {
    return (await (await this.page.request.get(`/api/jobs/${jobId}/executions`)).json()).data;
  }

  /** The status shown under the job's title. */
  status = (text) => this.page.getByRole('main').getByText(text, { exact: true }).first();
  live = () => this.page.getByRole('status').filter({ hasText: /^Live$/ });
}

export async function register(page) {
  const email = `${randomUUID()}@example.com`;
  await page.goto('/register');
  await page.getByLabel('Name').fill('Ada Example');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  return new Session(page, email);
}

/** `user` is a new account, already signed in. */
export const test = base.extend({
  user: async ({ page }, use) => {
    await use(await register(page));
  },
});
