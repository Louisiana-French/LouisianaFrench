import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { centralWeekStart } from '../centralWeek';

// The same instants and Mondays as tests/db/leaderboard_read.sql, so the phone and the server agree on the week.
const WEEKS = [
  ['an ordinary day', '2026-12-30T18:04:05.123Z', '2026-12-28T06:00:00.000Z'],
  ['the last second of an ordinary week', '2027-01-04T05:59:59.000Z', '2026-12-28T06:00:00.000Z'],
  ['the first second of the next one', '2027-01-04T06:00:00.000Z', '2027-01-04T06:00:00.000Z'],
  ['a week in summer', '2027-07-08T12:00:00.000Z', '2027-07-05T05:00:00.000Z'],
  ['Saturday before the clocks go forward', '2027-03-13T18:00:00.000Z', '2027-03-08T06:00:00.000Z'],
  ['Sunday after the clocks went forward', '2027-03-14T18:00:00.000Z', '2027-03-08T06:00:00.000Z'],
  ['the last second before that Monday', '2027-03-15T04:59:59.000Z', '2027-03-08T06:00:00.000Z'],
  ['that Monday', '2027-03-15T05:00:00.000Z', '2027-03-15T05:00:00.000Z'],
  ['Saturday before the clocks go back', '2027-11-06T18:00:00.000Z', '2027-11-01T05:00:00.000Z'],
  ['Sunday after the clocks went back', '2027-11-07T18:00:00.000Z', '2027-11-01T05:00:00.000Z'],
  ['the last second before that Monday too', '2027-11-08T05:59:59.000Z', '2027-11-01T05:00:00.000Z'],
  ['that Monday too', '2027-11-08T06:00:00.000Z', '2027-11-08T06:00:00.000Z']
];

afterEach(() => { jest.restoreAllMocks(); });

describe('centralWeekStart', () => {
  it.each(WEEKS)('finds the Monday of %s', (_name, instant, monday) => {
    expect(centralWeekStart(new Date(instant)).toISOString()).toBe(monday);
  });

  // Jest itself runs in Central Time, where a function that forgets the zone would pass too.
  it.each(['Asia/Tokyo', 'UTC', 'America/Los_Angeles'])('gives the same weeks on a phone in %s', (zone) => {
    const script = `
      const { centralWeekStart } = await import(process.argv[1]);
      const starts = JSON.parse(process.argv[2]).map((instant) => centralWeekStart(new Date(instant)).toISOString());
      console.log(JSON.stringify({ offset: new Date(0).getTimezoneOffset(), starts }));
    `;
    const printed = execFileSync(process.execPath, [
      '--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script,
      join(__dirname, '../centralWeek.ts'), JSON.stringify(WEEKS.map(([, instant]) => instant))
    ], { env: { ...process.env, TZ: zone, NODE_OPTIONS: '' }, encoding: 'utf8' });
    const { offset, starts } = JSON.parse(printed);
    expect(offset).toBe({ 'Asia/Tokyo': -540, UTC: 0, 'America/Los_Angeles': 480 }[zone]);
    expect(starts).toEqual(WEEKS.map(([, , monday]) => monday));
  });
});

describe('a platform that writes the time differently', () => {
  const real = Intl.DateTimeFormat.prototype.formatToParts;
  function hours(rewrite) {
    jest.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockImplementation(function (date) {
      return real.call(this, date).map((part) => (
        part.type === 'hour' ? { ...part, value: String(rewrite(Number(part.value))) } : part
      ));
    });
  }

  it('is understood when it writes midnight as 24', () => {
    hours((hour) => hour || 24);
    expect(centralWeekStart(new Date('2027-01-04T06:00:00Z')).toISOString()).toBe('2027-01-04T06:00:00.000Z');
  });

  it('is refused when it only has a 12-hour clock, instead of giving a wrong week', () => {
    hours((hour) => hour % 12 || 12);
    expect(() => centralWeekStart(new Date('2026-12-30T18:04:05Z'))).toThrow('cannot tell the time in Chicago');
  });
});
