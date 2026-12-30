import { describe, expect, it } from '@jest/globals';

import { ordinal, resetText, timeLeft, weekDates, xpText } from '../boardText';

describe('the words of the board', () => {
  it('writes places', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111, 113].map(ordinal)).toEqual(
      ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st', '111th', '113th']
    );
  });

  it('writes XP and the days of a week, whatever the zone of the phone', () => {
    expect([0, 999, 1240, 1000000].map(xpText)).toEqual(['0', '999', '1,240', '1,000,000']);
    expect(weekDates('2026-11-23')).toBe('Nov 23–29');
    expect(weekDates('2026-12-28')).toBe('Dec 28 – Jan 3');
  });

  // The clocks change on 2027-03-14 and 2027-11-07. The weeks have 167 and 169 hours.
  it.each([
    ['2027-03-08T06:00:00Z', '2027-03-15T05:00:00Z', '6d 23h left'],
    ['2027-03-14T07:59:00Z', '2027-03-15T05:00:00Z', '21h 1m left'],
    ['2027-11-01T05:00:00Z', '2027-11-08T06:00:00Z', '7d 1h left'],
    ['2027-11-07T06:30:00Z', '2027-11-08T06:00:00Z', '23h 30m left'],
    ['2026-12-28T06:00:01Z', '2026-12-28T06:01:00Z', '1m left'],
    ['2026-12-28T06:02:00Z', '2026-12-28T06:01:00Z', '0m left']
  ])('at %s, the week that ends at %s has %s', (now, endsAt, left) => {
    expect(timeLeft(endsAt, new Date(now))).toBe(left);
    expect(resetText(endsAt, new Date(now))).toBe(`Resets Mon 12:00 AM CT · ${left}`);
  });
});
