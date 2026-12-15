// Demonstrates crash recovery on the running Docker stack: starts a long job,
// kills the worker container that is executing it, and waits for another worker
// to finish it. Recovery takes 30-60 seconds with the default lock period.
//
// Usage: npm run demo:crash        (after `docker compose up`)
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

const BASE = process.env.BASE_URL ?? 'http://localhost:8080';
const started = Date.now();
const say = (text) => console.log(`[${((Date.now() - started) / 1000).toFixed(1).padStart(5)}s] ${text}`);
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();

let cookie = '';
async function api(path, body) {
  const response = await fetch(`${BASE}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), cookie },
    body: body && JSON.stringify(body),
  });
  const json = await response.json();
  if (!response.ok) throw new Error(`${path}: ${json.error.message}`);
  cookie ||= response.headers.get('set-cookie')?.split(';')[0] ?? '';
  return json.data;
}

async function until(condition, timeoutMs) {
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; await sleep(500)) {
    const result = await condition();
    if (result) return result;
  }
  throw new Error('Timed out');
}

await api('/api/auth/register', { name: 'Crash demo', email: `crash-demo-${randomUUID()}@example.com`, password: randomUUID() });
const { available } = await api('/api/workers/health');
if (available < 2) throw new Error(`This demo needs at least 2 running workers; found ${available}`);

const job = await api('/api/jobs', { name: 'Crash demo', type: 'DEMO_TASK', payload: { durationMs: 8000 }, maxAttempts: 1, timeoutSeconds: 60 });
const attempts = () => api(`/api/jobs/${job.id}/executions`);
const [first] = await until(async () => {
  const all = await attempts();
  return all.length > 0 && all;
}, 10_000);

// A worker's name is its container ID.
const victim = first.worker.name;
say(`Worker ${victim} started the job`);
await sleep(2000);
docker('kill', victim);
say(`Killed container ${victim} while it was working`);

try {
  await until(async () => (await attempts()).length > 1, 90_000);
  say('Another worker picked the job up');
  const { status } = await until(async () => {
    const current = await api(`/api/jobs/${job.id}`);
    return ['COMPLETED', 'FAILED'].includes(current.status) && current;
  }, 60_000);
  say(`Job finished with status ${status}`);
  console.table((await attempts()).map((e) => ({ attempt: e.attemptNumber, worker: e.worker?.name, status: e.status, seconds: e.durationMs / 1000, error: e.errorCode ?? '' })));
  if (status !== 'COMPLETED') process.exitCode = 1;
} finally {
  docker('start', victim);
  say('Restarted the killed container');
}
