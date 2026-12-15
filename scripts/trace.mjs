// Prints every log line about one job, from all API and worker containers, in order.
//
// Usage: npm run trace -- <job ID or trace ID>
import { execFileSync } from 'node:child_process';

const id = process.argv[2];
if (!/^[0-9a-f-]{36}$/i.test(id ?? '')) {
  console.error('Usage: npm run trace -- <job ID or trace ID>   (both are on the job page)');
  process.exit(1);
}

const output = execFileSync('docker', ['compose', 'logs', '--no-log-prefix', '--no-color', 'api', 'worker'], {
  encoding: 'utf8', maxBuffer: 1024 ** 3,
});
const entries = output.split('\n').flatMap((line) => {
  if (!line.startsWith('{')) return [];
  try {
    return [JSON.parse(line)];
  } catch {
    return [];
  }
});

// A job that was run again has several traces. Together they are its whole story.
const traces = new Set([id, ...entries.filter(({ jobId }) => jobId === id).map(({ traceId }) => traceId).filter(Boolean)]);
const story = entries.filter((entry) => traces.has(entry.traceId) || entry.jobId === id).sort((a, b) => a.time.localeCompare(b.time));
if (story.length === 0) {
  console.error('No log lines found. Logs are lost when containers are recreated.');
  process.exit(1);
}

const short = (value) => String(value).slice(0, 8);
for (const entry of story) {
  const { time, level, service, msg, traceId, executionId, workerId, attempt, code, req, res, responseTime, err } = entry;
  const details = [
    `trace=${short(traceId)}`,
    workerId && `worker=${short(workerId)}`,
    executionId && `execution=${short(executionId)}`,
    attempt && `attempt=${attempt}`,
    code && `code=${code}`,
    req && res && `${req.method} ${req.path} ${res.statusCode} ${responseTime}ms`,
    err && `error=${err.message}`,
  ].filter(Boolean);
  console.log(`${time.slice(11, 23)}  ${service.padEnd(6)} ${level.padEnd(5)} ${msg.padEnd(34)} ${details.join('  ')}`);
}
