import { defineConfig } from '@playwright/test';

/** `npm run test:e2e` starts the stack under test and sets BASE_URL. */
export default defineConfig({
  testDir: '.',
  outputDir: '../../test-results',
  reporter: [['list'], ['html', { outputFolder: '../../playwright-report', open: 'never' }]],
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: Boolean(process.env.CI),
  fullyParallel: true,
  workers: 4,
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:8080',
    // Windows always has Edge, which saves a browser download there.
    channel: process.env.E2E_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : undefined),
    timezoneId: 'Asia/Kolkata',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'app', testIgnore: 'resilience.spec.js' },
    // Stops containers, so nothing else may run at the same time.
    { name: 'resilience', testMatch: 'resilience.spec.js', dependencies: ['app'], fullyParallel: false, workers: 1 },
  ],
});
