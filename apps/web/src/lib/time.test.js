import { describe, expect, it } from 'vitest';
import { dateToLocalInput, dayEnd, dayStart, formatDuration, formatRelative, localInputToDate } from './time.js';

describe('localInputToDate', () => {
  it.each([
    ['2027-01-05T09:00', 'Asia/Kolkata', '2027-01-05T03:30:00.000Z'],
    ['2027-07-05T09:00', 'America/New_York', '2027-07-05T13:00:00.000Z'],
    ['2027-01-05T09:00', 'America/New_York', '2027-01-05T14:00:00.000Z'],
    // Either side of the spring change, then a time that does not exist.
    ['2027-03-14T01:59', 'America/New_York', '2027-03-14T06:59:00.000Z'],
    ['2027-03-14T03:00', 'America/New_York', '2027-03-14T07:00:00.000Z'],
    ['2027-03-14T02:30', 'America/New_York', '2027-03-14T07:30:00.000Z'],
    // The repeated hour in autumn, then just after it.
    ['2027-11-07T01:30', 'America/New_York', '2027-11-07T05:30:00.000Z'],
    ['2027-11-07T03:00', 'America/New_York', '2027-11-07T08:00:00.000Z'],
    ['2027-03-28T01:30', 'Europe/London', '2027-03-28T01:30:00.000Z'],
    ['2027-01-01T00:00', 'UTC', '2027-01-01T00:00:00.000Z'],
  ])('%s in %s is %s', (input, timezone, expected) => {
    expect(localInputToDate(input, timezone)?.toISOString()).toBe(expected);
  });

  it('returns null for an incomplete date', () => {
    expect(localInputToDate('', 'UTC')).toBeNull();
  });

  it('reverses dateToLocalInput', () => {
    const date = new Date('2027-07-01T18:45:00Z');
    for (const timezone of ['UTC', 'Asia/Kolkata', 'America/New_York']) {
      expect(localInputToDate(dateToLocalInput(date, timezone), timezone)).toEqual(date);
    }
  });
});

it('formats durations', () => {
  expect([null, 0, 999, 1500, 59_400, 59_900, 61_000, 3_725_000, 90_000_000].map((ms) => formatDuration(ms))).toEqual([
    '–', '0 ms', '999 ms', '1.5 s', '59 s', '1m 0s', '1m 1s', '1h 2m', '1d 1h',
  ]);
});

it('formats relative times', () => {
  const now = Date.parse('2027-01-01T12:00:00Z');
  expect(formatRelative('2027-01-01T11:59:58Z', now)).toBe('just now');
  expect(formatRelative('2027-01-01T11:58:00Z', now)).toBe('2 minutes ago');
  expect(formatRelative('2027-01-01T15:00:00Z', now)).toBe('in 3 hours');
});

it('finds where a local day begins and ends', () => {
  expect(dayStart('2027-01-31', 'Asia/Kolkata')).toBe('2027-01-30T18:30:00.000Z');
  expect(dayEnd('2027-01-31', 'Asia/Kolkata')).toBe('2027-01-31T18:29:59.999Z');
  // A 23-hour day.
  expect(dayStart('2027-03-14', 'America/New_York')).toBe('2027-03-14T05:00:00.000Z');
  expect(dayEnd('2027-03-14', 'America/New_York')).toBe('2027-03-15T03:59:59.999Z');
  expect([dayStart('', 'UTC'), dayEnd('', 'UTC')]).toEqual([undefined, undefined]);
});
