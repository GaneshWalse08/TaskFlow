/** Browsers still use these names for places that have since been renamed. */
const RENAMED: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Europe/Kiev': 'Europe/Kyiv',
};
const currentName = (zone: string) => RENAMED[zone] ?? zone;

export const TIMEZONES = [...new Set(['UTC', ...Intl.supportedValuesOf('timeZone').map(currentName).sort()])];
export const browserTimezone = () => currentName(Intl.DateTimeFormat().resolvedOptions().timeZone);

const pad = (value: number) => String(value).padStart(2, '0');

/** Minutes to add to UTC to get local time in `timezone` at that moment. */
function offsetMinutes(at: number, timezone: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: timezone, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    })
      .formatToParts(at)
      .map(({ type, value }) => [type, Number(value)]),
  ) as Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', number>;
  const local = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((local - Math.floor(at / 1000) * 1000) / 60_000);
}

/**
 * Converts the text of a datetime-local field, meant as local time in `timezone`,
 * to an instant. Returns null if it is not a date. Around a clock change, a time
 * that happens twice means the first one, and a time that is skipped moves forward.
 */
export function localInputToDate(value: string, timezone: string): Date | null {
  const asUtc = Date.parse(`${value}Z`);
  if (Number.isNaN(asUtc)) return null;
  const before = offsetMinutes(asUtc - 86_400_000, timezone);
  const guess = asUtc - before * 60_000;
  const actual = offsetMinutes(guess, timezone);
  if (actual === before) return new Date(guess);
  const second = asUtc - actual * 60_000;
  return new Date(offsetMinutes(second, timezone) === actual ? second : guess);
}

/** The reverse: an instant as a datetime-local value in `timezone`. */
export function dateToLocalInput(date: Date, timezone: string): string {
  const local = new Date(date.getTime() + offsetMinutes(date.getTime(), timezone) * 60_000);
  const day = `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(local.getUTCDate())}`;
  return `${day}T${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '–';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const seconds = ms / 1000;
  if (seconds < 59.5) return `${seconds < 9.95 ? seconds.toFixed(1) : Math.round(seconds)} s`;
  const total = Math.round(seconds);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m ${total % 60}s`;
}

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

export function formatRelative(value: string | Date, now = Date.now()): string {
  const seconds = Math.round((new Date(value).getTime() - now) / 1000);
  const size = Math.abs(seconds);
  if (size < 5) return 'just now';
  if (size < 60) return relative.format(seconds, 'second');
  if (size < 3600) return relative.format(Math.round(seconds / 60), 'minute');
  if (size < 86_400) return relative.format(Math.round(seconds / 3600), 'hour');
  return relative.format(Math.round(seconds / 86_400), 'day');
}

export function formatDateTime(value: string | Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).format(new Date(value));
}

/** The first and last moments of a "2027-01-31" date in `timezone`, as the API expects them. */
export const dayStart = (day: string, timezone: string) => localInputToDate(`${day}T00:00`, timezone)?.toISOString();
export function dayEnd(day: string, timezone: string): string | undefined {
  const midday = Date.parse(`${day}T12:00Z`);
  if (Number.isNaN(midday)) return undefined;
  const nextDay = new Date(midday + 86_400_000).toISOString().slice(0, 10);
  const next = localInputToDate(`${nextDay}T00:00`, timezone)!;
  return new Date(next.getTime() - 1).toISOString();
}
