import { describe, expect, it } from 'vitest';
import { InvalidCronError, nextRuns } from './cron.ts';

const runs = (expression: string, timezone: string, from: string, count = 1) =>
  nextRuns(expression, timezone, count, new Date(from)).map((date) => date.toISOString().replace(':00.000Z', 'Z'));

describe('nextRuns', () => {
  it('evaluates the expression in its timezone and returns UTC', () => {
    expect(runs('0 9 * * *', 'Asia/Kolkata', '2027-01-01T00:00:00Z')).toEqual(['2027-01-01T03:30Z']);
    expect(runs('0 9 * * MON', 'UTC', '2027-01-01T00:00:00Z')).toEqual(['2027-01-04T09:00Z']);
    expect(runs('0 9 * * THU', 'UTC', '2027-01-01T00:00:00Z')).toEqual(['2027-01-07T09:00Z']);
  });

  it('never returns the starting moment itself', () => {
    expect(runs('* * * * *', 'UTC', '2027-01-01T00:00:00Z')).toEqual(['2027-01-01T00:01Z']);
  });

  it('keeps local time across daylight saving changes, with one run per day', () => {
    // 02:30 does not exist on 14 March 2027 in New York.
    expect(runs('30 2 * * *', 'America/New_York', '2027-03-13T08:00:00Z', 2)).toEqual(['2027-03-14T07:30Z', '2027-03-15T06:30Z']);
    // 01:30 happens twice on 7 November 2027.
    expect(runs('30 1 * * *', 'America/New_York', '2027-11-06T06:00:00Z', 2)).toEqual(['2027-11-07T05:30Z', '2027-11-08T06:30Z']);
  });

  it.each(['', '* * * *', '* * * * * *', '@daily', '61 * * * *', '0 0 30 2 *', 'H * * * *', 'a b c d e', '*/0 * * * *'])(
    'rejects %j',
    (expression) => expect(() => nextRuns(expression, 'UTC')).toThrow(InvalidCronError),
  );
});
