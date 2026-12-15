import { CronExpressionParser } from 'cron-parser';

export class InvalidCronError extends Error {
  override name = 'InvalidCronError';
}

const FIELD = /^[\dA-Z*,/?#-]+$/i;

/**
 * The next run times after `after`, in UTC. Throws InvalidCronError.
 *
 * The parser also accepts seconds, missing fields, @macros and random "H" values.
 * Those are refused here, so that an expression always means what it appears to.
 * When clocks go forward, a run inside the skipped hour happens just after it.
 * When they go back, a daily run inside the repeated hour happens once.
 */
export function nextRuns(expression: string, timezone: string, count = 1, after = new Date()): Date[] {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new InvalidCronError('Use exactly five fields: minute, hour, day of month, month, day of week');
  }
  if (fields.some((field) => !FIELD.test(field) || /(^|,)H/i.test(field))) {
    throw new InvalidCronError('Contains characters that are not supported');
  }
  try {
    const iterator = CronExpressionParser.parse(fields.join(' '), { tz: timezone, currentDate: after });
    return Array.from({ length: count }, () => iterator.next().toDate());
  } catch (err) {
    throw new InvalidCronError(err instanceof Error ? err.message : 'Not a valid cron expression');
  }
}

export function nextRun(expression: string, timezone: string, after = new Date()): Date {
  return nextRuns(expression, timezone, 1, after)[0]!;
}
