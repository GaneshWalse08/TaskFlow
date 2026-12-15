// Entry point of the worker threads started by thread-runner.js.
import { parentPort, workerData } from 'node:worker_threads';
import { summarizeCsv } from './tasks/csv.js';
import { renderPdf } from './tasks/pdf.js';
import { transformRecords } from './tasks/transform.js';
import { TaskError } from './tasks/task-error.js';

export const TASKS = { summarizeCsv, renderPdf, transformRecords };

const { task, input } = workerData;
try {
  parentPort.postMessage({ ok: true, value: await TASKS[task](input) });
} catch (err) {
  // Errors lose their class between threads, so the expected kind is flagged.
  if (!(err instanceof TaskError)) throw err;
  parentPort.postMessage({ ok: false, code: err.code, message: err.message });
}
