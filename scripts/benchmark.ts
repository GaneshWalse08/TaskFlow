// Measures throughput and waiting time of the real system under controlled load.
//
// Usage: npm run benchmark              all scenarios, about 20 minutes
//        npm run benchmark -- workers   only the named scenarios
//
// Every run uses a disposable Docker stack. Jobs are created through the API while
// the queue is paused, then released together, so a run measures processing only.
// All times come from the execution records in PostgreSQL. Raw results go to
// docs/benchmarks/results.json, and the tables in docs/benchmark-report.md are updated.
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { cpus, release, totalmem, type } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { QUEUE_NAMES, QUEUE_PREFIX } from '@taskflow/queue';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import pg from 'pg';
import { Stack } from './stack.ts';

const USERS = 10;
const REPORT = new URL('../docs/benchmark-report.md', import.meta.url);
const RESULTS = new URL('../docs/benchmarks/results.json', import.meta.url);

interface Run {
  jobs: number;
  workers: number;
  /** Slots per worker for normal-priority jobs, the only kind used here. */
  slots: number;
  load: 'sleep' | 'csv';
  /** Work per job in milliseconds, for `sleep`. */
  durationMs?: number;
  /** Share of jobs whose first attempt fails on purpose. */
  failing?: number;
  /** Jobs per second, created while workers run. Without it, all jobs wait in the queue first. */
  arrivalRate?: number;
  repeats?: number;
}

const SCENARIOS: Record<string, { title: string; runs: Run[] }> = {
  size: {
    title: 'Number of jobs',
    runs: [100, 500, 1000, 5000].map((jobs) => ({ jobs, workers: 2, slots: 10, load: 'sleep', durationMs: 100 })),
  },
  workers: {
    title: 'Number of workers, jobs that wait',
    runs: [1, 2, 4, 8].map((workers) => ({ jobs: 1000, workers, slots: 5, load: 'sleep', durationMs: 100 })),
  },
  slots: {
    title: 'Slots per worker, jobs that wait',
    runs: [1, 5, 10, 25, 50].map((slots) => ({ jobs: slots === 1 ? 200 : 1000, workers: 1, slots, load: 'sleep', durationMs: 100 })),
  },
  overhead: {
    title: 'Empty jobs: the limit set by the system itself',
    runs: [1, 2, 4, 8].map((workers) => ({ jobs: 3000, workers, slots: 10, load: 'sleep', durationMs: 0 })),
  },
  cpu: {
    title: 'Number of workers, jobs that calculate',
    runs: [1, 2, 4, 8].map((workers) => ({ jobs: 300, workers, slots: 4, load: 'csv' })),
  },
  retries: {
    title: 'Failures',
    runs: [0, 0.2].map((failing) => ({ jobs: 1000, workers: 2, slots: 10, load: 'sleep', durationMs: 100, failing })),
  },
  steady: {
    title: 'Steady arrivals below capacity',
    runs: [25, 100].map((arrivalRate) => ({ jobs: arrivalRate * 20, workers: 2, slots: 10, load: 'sleep', durationMs: 100, arrivalRate })),
  },
};

interface Measurement {
  throughput: number;
  seconds: number;
  avgWaitMs: number;
  p95WaitMs: number;
  avgDurationMs: number;
  p95DurationMs: number;
  attempts: number;
  failedAttempts: number;
  completedJobs: number;
  /** Jobs finished by the least and the most busy worker. */
  perWorker: [least: number, most: number];
  createdPerSecond: number;
  /** Average and highest CPU use in cores, and highest memory in MB, per service. */
  resources: Record<string, { avgCores: number; maxCores: number; maxMemoryMb: number }>;
}
type Result = { scenario: string; run: Run } & Measurement & { all: Measurement[] };

const stack = new Stack({
  project: 'taskflow-bench',
  ports: { web: 8092, postgres: 5492, redis: 6492 },
  env: {
    LOG_LEVEL: 'warn',
    BCRYPT_ROUNDS: '4',
    RATE_LIMIT_API_PER_MINUTE: '1000000',
    RATE_LIMIT_AUTH_PER_15_MIN: '1000000',
    MAX_PENDING_JOBS_PER_USER: '1000000',
    MAX_PENDING_JOBS_TOTAL: '1000000',
    WORKER_PRIORITY_CONCURRENCY: '1',
    POSTGRES_MAX_CONNECTIONS: '300',
  },
});

const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;

async function request(path: string, cookie: string, body: object | Buffer, contentType = 'application/json') {
  const response = await fetch(`${stack.baseUrl}${path}`, {
    method: 'POST', headers: { 'Content-Type': contentType, cookie }, body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
  });
  const json = (await response.json()) as { data: { id: string }; error?: { message: string } };
  if (!response.ok) throw new Error(`${path}: ${json.error?.message}`);
  return { id: json.data.id, cookie: response.headers.get('set-cookie')?.split(';')[0] ?? cookie };
}

interface User {
  cookie: string;
  fileId?: string;
}

/** About 1 MB, identical on every run. */
const CSV = Buffer.from(`id,region,amount\n${Array.from({ length: 50_000 }, (_, i) => `${i},region-${i % 7},${(i * 37) % 1000}`).join('\n')}`);

const createUsers = () =>
  Promise.all(
    Array.from({ length: USERS }, async (_, i): Promise<User> => {
      const { cookie } = await request('/api/auth/register', '', { name: 'Benchmark', email: `bench-${i}@example.com`, password: 'benchmark-password' });
      return { cookie };
    }),
  );

function jobBody(run: Run, user: User, i: number) {
  if (run.load === 'csv') return { name: 'Benchmark', type: 'CSV_PROCESSING', payload: { fileId: user.fileId, summarize: ['amount'] } };
  // Spread evenly over the run, and the same jobs on every repeat.
  const fails = run.failing ? i % Math.round(1 / run.failing) === 0 : false;
  return {
    name: 'Benchmark', type: 'DEMO_TASK', payload: { durationMs: run.durationMs, failAttempts: fails ? 1 : 0 },
    maxAttempts: 3, backoffType: 'FIXED', backoffDelayMs: 1000,
  };
}

/** Reads CPU and memory until stopped. `docker stats` itself takes a second or two per reading. */
function watchResources() {
  const samples = new Map<string, { cores: number; memoryMb: number }[]>();
  let stopped = false;
  const serviceOf = new Map(['api', 'worker', 'postgres', 'redis'].flatMap((service) => stack.containers(service).map((id) => [id.slice(0, 12), service] as const)));
  const toMb = (text: string) => parseFloat(text) * (text.includes('GiB') ? 1024 : text.includes('KiB') ? 1 / 1024 : 1);
  const done = (async () => {
    while (!stopped) {
      const { stdout } = await promisify(execFile)('docker', ['stats', '--no-stream', '--format', '{{.ID}} {{.CPUPerc}} {{.MemUsage}}', ...serviceOf.keys()]);
      if (stopped) break;
      const totals = new Map<string, { cores: number; memoryMb: number }>();
      for (const line of stdout.trim().split('\n')) {
        const [id, cpu, memory] = line.split(' ') as [string, string, string];
        const service = serviceOf.get(id.slice(0, 12));
        if (!service) continue;
        const total = totals.get(service) ?? { cores: 0, memoryMb: 0 };
        totals.set(service, { cores: total.cores + parseFloat(cpu) / 100, memoryMb: total.memoryMb + toMb(memory) });
      }
      for (const [service, total] of totals) samples.set(service, [...(samples.get(service) ?? []), total]);
    }
  })();
  return async (): Promise<Measurement['resources']> => {
    stopped = true;
    await done;
    return Object.fromEntries(
      [...samples].map(([service, all]) => [
        service,
        {
          avgCores: all.reduce((sum, { cores }) => sum + cores, 0) / all.length,
          maxCores: Math.max(...all.map(({ cores }) => cores)),
          maxMemoryMb: Math.max(...all.map(({ memoryMb }) => memoryMb)),
        },
      ]),
    );
  };
}

async function measure(run: Run, users: User[], db: pg.Client, queues: Queue[]): Promise<Measurement> {
  // Every run starts with empty tables, so earlier runs cannot slow down later ones.
  await db.query('TRUNCATE "Job" CASCADE');
  await Promise.all(queues.map((queue) => queue.obliterate({ force: true })));
  // Emptying the job table also empties the file table, which refers to it.
  if (run.load === 'csv') {
    await Promise.all(users.map(async (user) => {
      user.fileId = (await request('/api/files?name=input.csv', user.cookie, CSV, 'text/csv')).id;
    }));
  }
  await db.query('VACUUM ANALYZE');

  const create = async (i: number) => {
    const user = users[i % users.length]!;
    await request('/api/jobs', user.cookie, jobBody(run, user, i));
  };
  const startedAt = performance.now();
  let stopWatching: ReturnType<typeof watchResources>;
  let createdPerSecond: number;
  if (run.arrivalRate) {
    stopWatching = watchResources();
    const pending: Promise<void>[] = [];
    for (let i = 0; i < run.jobs; i++) {
      await sleep(Math.max(0, startedAt + (i * 1000) / run.arrivalRate - performance.now()));
      pending.push(create(i));
    }
    await Promise.all(pending);
    createdPerSecond = run.jobs / ((performance.now() - startedAt) / 1000);
  } else {
    await Promise.all(queues.map((queue) => queue.pause()));
    let next = 0;
    await Promise.all(Array.from({ length: 50 }, async () => {
      while (next < run.jobs) await create(next++);
    }));
    createdPerSecond = run.jobs / ((performance.now() - startedAt) / 1000);
    stopWatching = watchResources();
    await Promise.all(queues.map((queue) => queue.resume()));
  }

  const finished = async () =>
    Number((await db.query(`SELECT count(*) FROM "Job" WHERE "status" IN ('COMPLETED', 'FAILED', 'TIMED_OUT')`)).rows[0].count);
  for (const deadline = Date.now() + 600_000; (await finished()) < run.jobs; await sleep(200)) {
    if (Date.now() > deadline) throw new Error('The jobs did not finish in 10 minutes');
  }
  const resources = await stopWatching();

  const { rows: [row] } = await db.query(`
    SELECT extract(epoch FROM max(e."completedAt") - min(e."startedAt"))::float AS seconds,
      avg(e."queueWaitMs")::float AS "avgWaitMs",
      percentile_cont(0.95) WITHIN GROUP (ORDER BY e."queueWaitMs") AS "p95WaitMs",
      avg(e."durationMs") FILTER (WHERE e."status" = 'COMPLETED')::float AS "avgDurationMs",
      percentile_cont(0.95) WITHIN GROUP (ORDER BY e."durationMs") FILTER (WHERE e."status" = 'COMPLETED') AS "p95DurationMs",
      count(*)::int AS attempts,
      count(*) FILTER (WHERE e."status" <> 'COMPLETED')::int AS "failedAttempts",
      count(*) FILTER (WHERE e."status" = 'COMPLETED')::int AS "completedJobs"
    FROM "JobExecution" e`);
  const { rows: shares } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "JobExecution" GROUP BY "workerId" ORDER BY n`);
  return {
    ...row,
    throughput: run.jobs / row.seconds,
    // A worker that got nothing has no rows.
    perWorker: [shares.length < run.workers ? 0 : shares[0]!.n, shares.at(-1)!.n],
    createdPerSecond,
    resources,
  };
}

const ms = (value: number) => (value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(1)} s`);
const cores = (value: number | undefined) => (value === undefined ? '–' : value.toFixed(1));

function table(results: Result[]): string {
  const header = [
    'Jobs', 'Workers × slots', 'Work per job', 'Throughput (jobs/s)', 'Range', 'Total time', 'Avg wait', 'P95 wait', 'Avg run time', 'Failed attempts', 'Jobs per worker', 'Worker CPU (cores)', 'PostgreSQL CPU',
  ];
  const rows = results.map(({ run, all, ...r }) => [
    run.jobs + (run.arrivalRate ? ` at ${run.arrivalRate}/s` : ''),
    `${run.workers} × ${run.slots}`,
    run.load === 'csv' ? '1 MB CSV' : `${run.durationMs} ms`,
    `**${r.throughput.toFixed(0)}**`,
    all.length > 1 ? `${Math.min(...all.map((m) => m.throughput)).toFixed(0)}–${Math.max(...all.map((m) => m.throughput)).toFixed(0)}` : '1 run',
    `${r.seconds.toFixed(1)} s`,
    ms(r.avgWaitMs), ms(r.p95WaitMs), ms(r.avgDurationMs),
    r.failedAttempts ? `${((100 * r.failedAttempts) / r.attempts).toFixed(1)}%` : '0',
    r.perWorker[0] === r.perWorker[1] ? r.perWorker[0] : r.perWorker.join('–'),
    cores(r.resources.worker?.avgCores), cores(r.resources.postgres?.avgCores),
  ]);
  return [header, header.map(() => '---'), ...rows].map((cells) => `| ${cells.join(' | ')} |`).join('\n');
}

function save(results: Result[], environment: Record<string, string>): void {
  writeFileSync(RESULTS, `${JSON.stringify({ environment, results }, null, 2)}\n`);
  const sections = Object.entries(SCENARIOS).flatMap(([name, { title }]) => {
    const own = results.filter(({ scenario }) => scenario === name);
    return own.length > 0 ? [`### ${title}\n\n${table(own)}`] : [];
  });
  const facts = Object.entries(environment).map(([key, value]) => `| ${key} | ${value} |`).join('\n');
  const generated = `| Environment | |\n|---|---|\n${facts}\n\n${sections.join('\n\n')}`;
  const report = readFileSync(REPORT, 'utf8');
  const updated = report.replace(/(<!-- results:start -->\n)[\s\S]*(\n<!-- results:end -->)/, (_all, start: string, end: string) => start + generated + end);
  if (updated === report && !report.includes(generated)) console.warn('docs/benchmark-report.md has no place for the results');
  writeFileSync(REPORT, updated);
}

const only = process.argv.slice(2);
const unknown = only.filter((name) => !(name in SCENARIOS));
if (unknown.length > 0) {
  console.error(`Unknown scenario: ${unknown.join(', ')}. Choose from: ${Object.keys(SCENARIOS).join(', ')}`);
  process.exit(1);
}

const earlier = only.length > 0 ? (JSON.parse(readFileSync(RESULTS, 'utf8')) as { results: Result[] }).results.filter(({ scenario }) => !only.includes(scenario)) : [];
const results: Result[] = [...earlier];
const docker = (await promisify(execFile)('docker', ['info', '--format', '{{.ServerVersion}}, {{.NCPU}} CPUs, {{.MemTotal}} bytes of memory'])).stdout.trim();
const environment = {
  Date: new Date().toISOString().slice(0, 10),
  Processor: `${cpus()[0]!.model.trim()}, ${cpus().length} threads`,
  Memory: `${Math.round(totalmem() / 1024 ** 3)} GB`,
  System: `${type()} ${release()}`,
  Docker: docker.replace(/(\d+) bytes/, (_all, bytes: string) => `${(Number(bytes) / 1024 ** 3).toFixed(1)} GB`),
  Node: process.version,
};

let db: pg.Client | undefined;
let redis: Redis | undefined;
try {
  console.log('Building and starting the benchmark stack...');
  stack.up({ workers: 1, build: true });
  db = new pg.Client({ connectionString: stack.databaseUrl });
  await db.connect();
  redis = new Redis(stack.redisUrl, { maxRetriesPerRequest: null });
  const queues = QUEUE_NAMES.map((name) => new Queue(name, { connection: redis!, prefix: QUEUE_PREFIX }));
  const users = await createUsers();

  for (const [scenario, { title, runs }] of Object.entries(SCENARIOS)) {
    if (only.length > 0 && !only.includes(scenario)) continue;
    console.log(`\n${title}`);
    for (const run of runs) {
      stack.up({ workers: run.workers, env: { WORKER_STANDARD_CONCURRENCY: String(run.slots) } });
      // Not counted: the first jobs of a new process are slower while code is compiled.
      await measure({ ...run, jobs: 20 * run.workers, failing: 0, arrivalRate: undefined }, users, db, queues);
      const all: Measurement[] = [];
      for (let i = 0; i < (run.repeats ?? 3); i++) all.push(await measure(run, users, db, queues));
      const middle = all.find(({ throughput }) => throughput === median(all.map((m) => m.throughput)))!;
      results.push({ scenario, run, ...middle, all });
      console.log(`  ${JSON.stringify(run)}: ${all.map((m) => m.throughput.toFixed(0)).join(', ')} jobs/s`);
      save(results, environment);
    }
  }
  await Promise.all(queues.map((queue) => queue.close()));
} finally {
  redis?.disconnect();
  await db?.end().catch(() => undefined);
  stack.down();
}
