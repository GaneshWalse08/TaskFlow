// Runs Redis, the API, a worker and nginx in one container. If one of them ends,
// all stop, and the host starts a new container.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

for (const name of ['DATABASE_URL', 'JWT_SECRET']) {
  if (process.env[name]) continue;
  console.error(`Set ${name} in the settings of the hosting service.`);
  process.exit(1);
}

// The host chooses the public port.
writeFileSync('/tmp/nginx.conf', readFileSync('nginx.conf', 'utf8').replace('__PORT__', String(Number(process.env.PORT) || 10000)));

const children = new Map();
let stopping = false;

function run(name, command, args, options = {}) {
  const child = spawn(command, args, { stdio: 'inherit', ...options });
  children.set(name, child);
  child.on('error', (err) => console.error(`${name} could not start: ${err.message}`));
  child.on('close', (code, signal) => {
    children.delete(name);
    if (!stopping) {
      console.error(`${name} ended unexpectedly (${signal ?? code})`);
      stop(1);
    }
  });
}

/** The worker hands back its jobs and the API finishes its requests before Redis goes away. */
async function stop(exitCode) {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(exitCode), 25_000).unref();
  for (const names of [['worker', 'api'], ['nginx', 'redis']]) {
    await Promise.all(names.flatMap((name) => {
      const child = children.get(name);
      if (!child) return [];
      child.kill('SIGTERM');
      return [new Promise((done) => { child.once('close', done); })];
    }));
  }
  process.exit(exitCode);
}

process.on('SIGTERM', () => void stop(0));
process.on('SIGINT', () => void stop(0));

// Nothing is saved to disk: the API rebuilds the queues from PostgreSQL.
run('redis', 'redis-server', ['--bind', '127.0.0.1', '--save', '', '--appendonly', 'no', '--maxmemory', '48mb', '--maxmemory-policy', 'noeviction', '--dir', '/tmp', '--loglevel', 'warning']);
run('api', 'node', ['--max-old-space-size=128', 'dist/server.js'], { cwd: 'apps/api' });

// One after the other, because a free plan has very little processor time.
while (!stopping) {
  const ready = await fetch('http://127.0.0.1:4000/health/live').then((res) => res.ok, () => false);
  if (ready) break;
  await sleep(500);
}
if (!stopping) {
  // Opens the public port only now, so visitors see the host's waiting page and not an error.
  run('nginx', 'nginx', ['-e', '/dev/stderr', '-c', '/tmp/nginx.conf', '-g', 'daemon off;']);
  run('worker', 'node', ['--max-old-space-size=128', 'dist/worker.js'], { cwd: 'apps/worker' });
}
