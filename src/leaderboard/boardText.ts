// TBD-copy: every sentence of the board is an English placeholder until a speaker has written the others.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

export function ordinal(rank: number): string {
  const tens = rank % 100;
  if (tens >= 11 && tens <= 13) return `${rank}th`;
  return `${rank}${['th', 'st', 'nd', 'rd'][rank % 10] ?? 'th'}`;
}

export const xpText = (xp: number) => String(xp).replace(/\B(?=(\d{3})+$)/g, ',');

// `weekStart` is a Monday, such as '2026-12-28'. The days are Chicago's, so the phone's own time zone has no say.
export function weekDates(weekStart: string): string {
  const monday = new Date(`${weekStart.slice(0, 10)}T00:00:00Z`);
  const sunday = new Date(monday.getTime() + 6 * DAY);
  const start = `${MONTHS[monday.getUTCMonth()]} ${monday.getUTCDate()}`;
  return monday.getUTCMonth() === sunday.getUTCMonth()
    ? `${start}–${sunday.getUTCDate()}`
    : `${start} – ${MONTHS[sunday.getUTCMonth()]} ${sunday.getUTCDate()}`;
}

export function timeLeft(endsAt: string, now: Date): string {
  const minutes = Math.max(0, Math.ceil((Date.parse(endsAt) - now.getTime()) / MINUTE));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return `${days}d ${hours}h left`;
  return hours ? `${hours}h ${minutes % 60}m left` : `${minutes}m left`;
}

export const resetText = (endsAt: string, now: Date) => `Resets Mon 12:00 AM CT · ${timeLeft(endsAt, now)}`;
