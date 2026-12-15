import { z } from 'zod';

/**
 * True when PostgreSQL can store every string inside `value`. NUL characters and
 * unpaired surrogates are valid JSON but are rejected by text and jsonb columns.
 */
export function isStorable(value: unknown): boolean {
  if (typeof value === 'string') return !value.includes('\0') && value.isWellFormed();
  if (Array.isArray(value)) return value.every(isStorable);
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).every(([key, item]) => isStorable(key) && isStorable(item));
  }
  return true;
}

export const timezoneSchema = z.string().max(64).refine(
  (tz) => {
    // Intl accepts offsets too, but PostgreSQL reads "+05:30" as five and a half hours behind UTC.
    if (/^[+-]/.test(tz)) return false;
    try {
      new Intl.DateTimeFormat('en', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  },
  { error: 'Unknown timezone. Use an IANA name such as Asia/Kolkata.' },
);

export const idParamSchema = z.strictObject({ id: z.uuid() });

/** Limits for retry and timeout settings, shared by jobs and user defaults. */
export const maxAttemptsSchema = z.int().min(1).max(10);
export const backoffDelayMsSchema = z.int().min(100).max(3_600_000);
export const timeoutSecondsSchema = z.int().min(1).max(3600);
