import { centralWeekStart } from '../leaderboard/centralWeek';

export type FakeBoard = { usernames: Record<string, string | null>; onBoard: Set<string>; xp: Record<string, number> };

const DAY = 24 * 60 * 60 * 1000;
const NEAR = 2;

// The board that the server's `leaderboard` answers with, for tests and for builds with the fake account.
export function fakeBoard({ usernames, onBoard, xp }: FakeBoard, me: string | null, language: unknown, now: Date) {
  const start = centralWeekStart(now);
  // A day late, then back to Monday 00:00, because a week with a clock change is not 7 days.
  const end = centralWeekStart(new Date(start.getTime() + 8 * DAY));
  const ranked = [...onBoard].filter((id) => usernames[id] && xp[id]).sort((a, b) => xp[b] - xp[a]);
  const rows = ranked.map((id) => {
    const rank = ranked.findIndex((other) => xp[other] === xp[id]) + 1;
    return {
      rank, username: usernames[id], xp: xp[id], tied: ranked.filter((other) => xp[other] === xp[id]).length > 1,
      podium: rank <= 3 ? rank : null, activeWeek: xp[id] >= 500, isMe: id === me
    };
  });
  const at = rows.findIndex(({ isMe }) => isMe);
  const mine = rows[at];
  const above = mine && rows.findLast(({ rank }) => rank < mine.rank);
  const around = at >= 10 ? rows.slice(Math.max(10, at - NEAR), at + NEAR + 1) : [];
  function place() {
    if (!me) return { state: 'guest' };
    if (!usernames[me]) return { state: 'no_username', xp: xp[me] ?? 0 };
    if (!onBoard.has(me)) return { state: 'not_joined', xp: xp[me] ?? 0 };
    if (!mine) return { state: 'no_xp' };
    return { state: 'ranked', rank: mine.rank, xp: mine.xp, tied: mine.tied, gapToNext: above ? above.xp - mine.xp : null, nextRank: above?.rank ?? null };
  }
  return {
    weekStart: start.toISOString().slice(0, 10), startsAt: start.toISOString(), endsAt: end.toISOString(), language,
    rankedCount: rows.length, top: rows.slice(0, 10), around, me: place()
  };
}
