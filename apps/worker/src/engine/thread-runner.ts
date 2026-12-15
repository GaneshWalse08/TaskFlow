import { Worker } from 'node:worker_threads';
import { PermanentError } from './errors.ts';
import type { TASKS } from './thread.ts';

type Tasks = typeof TASKS;
type Reply = { ok: true; value: unknown } | { ok: false; code: string; message: string };

// Source files run directly in development and are bundled to .js for production.
const entry = new URL(import.meta.url.endsWith('.ts') ? './thread.ts' : './thread.js', import.meta.url);
const MAX_HEAP_MB = 256;

/**
 * Runs CPU-heavy work in its own thread. On the main thread it would block lock
 * renewal and heartbeats, so the job would look abandoned and run twice. A thread
 * can also be stopped mid-calculation, and cannot exhaust the process's memory.
 */
export function runInThread<Name extends keyof Tasks>(
  task: Name,
  input: Parameters<Tasks[Name]>[0],
  signal: AbortSignal,
): Promise<Awaited<ReturnType<Tasks[Name]>>> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const thread = new Worker(entry, { workerData: { task, input }, resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB } });
    const stop = () => {
      void thread.terminate();
      reject(signal.reason);
    };
    signal.addEventListener('abort', stop, { once: true });
    thread.once('message', (reply: Reply) => {
      if (reply.ok) resolve(reply.value as Awaited<ReturnType<Tasks[Name]>>);
      else reject(new PermanentError(reply.code, reply.message));
    });
    thread.once('error', (err: NodeJS.ErrnoException) => {
      const outOfMemory = err.code === 'ERR_WORKER_OUT_OF_MEMORY';
      reject(outOfMemory ? new PermanentError('TOO_LARGE', 'The job needed too much memory') : err);
    });
    thread.once('exit', (code) => {
      signal.removeEventListener('abort', stop);
      // Has no effect if a result has already arrived.
      reject(new Error(`Worker thread exited with code ${code}`));
    });
  });
}
