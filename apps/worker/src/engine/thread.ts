// Entry point of the worker threads started by thread-runner.ts.
import { parentPort, workerData } from 'node:worker_threads';
import { summarizeCsv } from './tasks/csv.ts';
import { renderPdf } from './tasks/pdf.ts';
import { transformRecords } from './tasks/transform.ts';
import { TaskError } from './tasks/task-error.ts';

export const TASKS = { summarizeCsv, renderPdf, transformRecords };

const { task, input } = workerData as { task: keyof typeof TASKS; input: never };
try {
  parentPort!.postMessage({ ok: true, value: await TASKS[task](input) });
} catch (err) {
  // Errors lose their class between threads, so the expected kind is flagged.
  if (!(err instanceof TaskError)) throw err;
  parentPort!.postMessage({ ok: false, code: err.code, message: err.message });
}
