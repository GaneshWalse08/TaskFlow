import { Prisma, type User } from '@taskflow/database';
import { timezoneSchema } from '@taskflow/validation';
import { z } from 'zod';

/** Periods that charts can show, each with the size of one chart point. */
const RANGES = {
  '1h': { unit: 'minute', buckets: 60 },
  '24h': { unit: 'hour', buckets: 24 },
  '7d': { unit: 'day', buckets: 7 },
  '30d': { unit: 'day', buckets: 30 },
} as const;

export const periodSchema = z.strictObject({
  range: z.enum(['1h', '24h', '7d', '30d']).default('24h'),
  /** Where days begin. Defaults to the user's own timezone. */
  timezone: timezoneSchema.optional(),
});

/** SQL pieces that divide a period into whole minutes, hours or local days, oldest first. */
export function period(query: z.infer<typeof periodSchema>, user: User) {
  const timezone = query.timezone ?? user.timezone;
  const { unit, buckets } = RANGES[query.range];
  const step = Prisma.sql`${`1 ${unit}`}::interval`;
  // Starts on a whole unit, so the first point is complete.
  const start = Prisma.sql`date_add(date_trunc(${unit}, now(), ${timezone}), -(${`${buckets - 1} ${unit}`}::interval), ${timezone})`;
  return {
    range: query.range,
    timezone,
    unit,
    start,
    /** Every point of the period. A table named "bucket" with the column "at". */
    points: Prisma.sql`SELECT generate_series(${start}, now(), ${step}, ${timezone}) AS "at"`,
    /** The point that a moment belongs to. */
    pointOf: (column: Prisma.Sql) => Prisma.sql`date_trunc(${unit}, ${column}, ${timezone})`,
    /** Every point that overlaps the time between two moments. */
    pointsBetween: (from: Prisma.Sql, to: Prisma.Sql) =>
      Prisma.sql`generate_series(date_trunc(${unit}, ${from}, ${timezone}), ${to}, ${step}, ${timezone})`,
    endOf: (at: Prisma.Sql) => Prisma.sql`date_add(${at}, ${step}, ${timezone})`,
  };
}
export type Period = ReturnType<typeof period>;
