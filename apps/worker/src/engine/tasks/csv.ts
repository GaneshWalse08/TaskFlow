import { CsvError, parse } from 'csv-parse/sync';
import { TaskError } from './task-error.ts';

type ColumnSummary = {
  count: number;
  /** Cells that are empty or not numbers. They are left out of the figures. */
  skipped: number;
  sum: number;
  min: number | null;
  max: number | null;
  average: number | null;
};

export function summarizeCsv({ text, delimiter, summarize }: { text: string; delimiter: string; summarize: string[] }) {
  let rows: string[][];
  try {
    rows = parse(text, { delimiter, bom: true, skip_empty_lines: true, trim: true });
  } catch (err) {
    if (err instanceof CsvError) throw new TaskError('INVALID_CSV', `The CSV could not be read: ${err.message}`.slice(0, 500));
    throw err;
  }
  const [header, ...records] = rows;
  if (!header) throw new TaskError('INVALID_CSV', 'The CSV is empty');

  const missing = summarize.filter((column) => !header.includes(column));
  if (missing.length > 0) throw new TaskError('UNKNOWN_COLUMN', `Columns not found: ${missing.join(', ')}`);

  const summaries = summarize.map((column): [string, ColumnSummary] => {
    const index = header.indexOf(column);
    const summary: ColumnSummary = { count: 0, skipped: 0, sum: 0, min: null, max: null, average: null };
    for (const record of records) {
      const cell = record[index] ?? '';
      const value = Number(cell);
      if (cell === '' || !Number.isFinite(value)) {
        summary.skipped++;
        continue;
      }
      summary.count++;
      summary.sum += value;
      summary.min = Math.min(summary.min ?? value, value);
      summary.max = Math.max(summary.max ?? value, value);
    }
    if (summary.count > 0) summary.average = summary.sum / summary.count;
    return [column, summary];
  });
  return { rowCount: records.length, columns: header.slice(0, 100), summary: Object.fromEntries(summaries) };
}
