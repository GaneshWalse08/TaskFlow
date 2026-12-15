// Runs the browser tests against a disposable Docker stack, then removes it.
// Usage: npm run test:e2e [-- <Playwright options>]
// Set E2E_KEEP=1 to leave the stack running afterwards.
import { spawnSync } from 'node:child_process';
import { Stack } from './stack.ts';

const stack = new Stack({
  project: 'taskflow-e2e',
  ports: { web: 8091, postgres: 5491, redis: 6491 },
  env: {
    ENVIRONMENT_NAME: 'e2e',
    // Recovers crashed jobs in 5 to 10 seconds instead of 30 to 60.
    WORKER_LOCK_MS: '5000',
    RATE_LIMIT_API_PER_MINUTE: '100000',
    RATE_LIMIT_AUTH_PER_15_MIN: '100000',
  },
});

let status: number;
try {
  console.log('Building and starting the test stack...');
  stack.up({ workers: 2, apis: 2, build: true });
  const result = spawnSync('npx', ['playwright', 'test', '--config', 'tests/e2e/playwright.config.ts', ...process.argv.slice(2)], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, BASE_URL: stack.baseUrl, E2E_PROJECT: 'taskflow-e2e' },
  });
  status = result.status ?? 1;
  if (status !== 0) console.log(stack.compose('logs', '--no-color', '--tail', '60', 'api', 'worker'));
} finally {
  if (process.env.E2E_KEEP) console.log(`The stack is still running at ${stack.baseUrl}`);
  else stack.down();
}
process.exit(status);
