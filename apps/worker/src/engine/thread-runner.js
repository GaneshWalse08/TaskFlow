import { Worker } from 'node:worker_threads';
import { PermanentError } from './errors.js';

// Source files run directly in development and are bundled to .js for production.
const entry = new URL('./thread.js', import.meta.url);
const MAX_HEAP_MB = 256;

/**
 * Runs CPU-heavy work in its own thread. On the main thread it would block lock
 * renewal and heartbeats, so the job would look abandoned and run twice. A thread
 * can also be stopped mid-calculation, and cannot exhaust the process's memory.
 */
export function runInThread(task, input, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const thread = new Worker(entry, { workerData: { task, input }, resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB } });
    const stop = () => {
      void thread.terminate();
      reject(signal.reason);
    };
    signal.addEventListener('abort', stop, { once: true });
    thread.once('message', (reply) => {
      if (reply.ok) resolve(reply.value);
      else reject(new PermanentError(reply.code, reply.message));
    });
    thread.once('error', (err) => {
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
