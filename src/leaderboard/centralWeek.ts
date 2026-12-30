let formatter: Intl.DateTimeFormat | undefined;

// The time a clock in Chicago shows at `instant`, read as if it were UTC.
function centralClock(instant: Date): number {
  formatter ??= new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  const parts = Object.fromEntries(formatter.formatToParts(instant).map(({ type, value }) => [type, Number(value)]));
  // Some platforms write midnight as 24.
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second);
}

// Monday 00:00 in Central Time, like leaderboard_week_start on the server.
export function centralWeekStart(date: Date): Date {
  const clock = new Date(centralClock(date));
  const daysSinceMonday = (clock.getUTCDay() + 6) % 7;
  const monday = Date.UTC(clock.getUTCFullYear(), clock.getUTCMonth(), clock.getUTCDate() - daysSinceMonday);
  // Monday 00:00 UTC is Sunday evening in Chicago. The clocks change on Sunday at 02:00, so the
  // offset is already Monday's.
  const start = new Date(monday + (monday - centralClock(new Date(monday))));
  if (centralClock(start) !== monday) throw new Error('This device cannot tell the time in Chicago');
  return start;
}

// 8 days on, then back to Monday, because a week with a clock change does not have 168 hours.
export const nextCentralWeekStart = (date: Date) => centralWeekStart(new Date(centralWeekStart(date).getTime() + 8 * 24 * 60 * 60 * 1000));
