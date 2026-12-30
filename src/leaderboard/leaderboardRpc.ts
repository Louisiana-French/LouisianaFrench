import { firstOf } from '../account/accountConnector';
import { invoke, row, type Rpc } from '../identity/username';

export type Language = 'cajun' | 'kreole';
export type XpEvent = { clientEventId: string; amount: number; language: Language; earnedAt: string };

// 'network' stands for every call without a usable answer. The same call can be made again.
type Failed<Refusal extends string> = { ok: false; reason: 'network' | Refusal };

const XP_REJECTIONS = ['invalid', 'future', 'stale', 'over_event_cap', 'over_daily_cap'] as const;
// 'other' is a reason that only a newer server knows. The event is refused all the same.
export type XpRejection = (typeof XP_REJECTIONS)[number] | 'other';
type RecordedXp = {
  accepted: string[];
  duplicate: string[];
  rejected: { clientEventId: string; reason: XpRejection }[];
};
export type RecordXpResult = ({ ok: true } & RecordedXp) | Failed<'not_signed_in' | 'invalid_batch'>;

export type OptInResult =
  | { ok: true; optedIn: boolean }
  | Failed<'no_username' | 'not_signed_in' | 'invalid'>;

export type BoardRow = {
  rank: number; username: string; xp: number; tied: boolean; podium: 1 | 2 | 3 | null; activeWeek: boolean; isMe: boolean;
};
export type BoardMe =
  | { state: 'guest' }
  | { state: 'no_xp' }
  | { state: 'no_username' | 'not_joined'; xp: number }
  | { state: 'ranked'; rank: number; xp: number; tied: boolean; gapToNext: number | null; nextRank: number | null };
export type Board = {
  weekStart: string; startsAt: string; endsAt: string; language: Language;
  rankedCount: number; top: BoardRow[]; around: BoardRow[]; me: BoardMe;
};
export type LeaderboardResult = { ok: true; board: Board } | Failed<'invalid_language' | 'invalid_week'>;

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;
const isText = (value: unknown): value is string => typeof value === 'string';
const isTime = (value: unknown): value is string => isText(value) && !Number.isNaN(Date.parse(value));

// One unreadable item makes the whole list unreadable.
function listOf<T>(value: unknown, parse: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  const items = value.map(parse).filter((item) => item !== null);
  return items.length === value.length ? items : null;
}

function failed<Refusal extends string>(answer: unknown, refusals: readonly Refusal[]): Failed<Refusal> {
  return { ok: false, reason: refusals.find((refusal) => refusal === answer) ?? 'network' };
}

function parseRecordXp(answer: Record<string, unknown> | null): RecordXpResult {
  const ids = (value: unknown) => listOf(value, (id) => (isText(id) ? id : null));
  const accepted = ids(answer?.accepted);
  const duplicate = ids(answer?.duplicate);
  const rejected = listOf(answer?.rejected, (item) => {
    const found = row(item);
    if (!isText(found?.client_event_id) || !isText(found.reason)) return null;
    const reason: XpRejection = XP_REJECTIONS.find((known) => known === found.reason) ?? 'other';
    return { clientEventId: found.client_event_id, reason };
  });
  if (!accepted || !duplicate || !rejected) return failed(answer?.error, ['not_signed_in', 'invalid_batch']);
  return { ok: true, accepted, duplicate, rejected };
}

function parseOptIn(answer: Record<string, unknown> | null): OptInResult {
  if (answer?.ok === true && typeof answer.optedIn === 'boolean') return { ok: true, optedIn: answer.optedIn };
  return failed(answer?.ok === false && answer.reason, ['no_username', 'not_signed_in', 'invalid']);
}

function parseRow(value: unknown): BoardRow | null {
  const { rank, username, xp, tied, podium, activeWeek, isMe } = row(value) ?? {};
  if (!isCount(rank) || !isText(username) || !isCount(xp)) return null;
  if (podium !== null && podium !== 1 && podium !== 2 && podium !== 3) return null;
  if (typeof tied !== 'boolean' || typeof activeWeek !== 'boolean' || typeof isMe !== 'boolean') return null;
  return { rank, username, xp, tied, podium, activeWeek, isMe };
}

function parseMe(value: unknown): BoardMe | null {
  const { state, rank, xp, tied, gapToNext, nextRank } = row(value) ?? {};
  if (state === 'guest' || state === 'no_xp') return { state };
  if (!isCount(xp)) return null;
  if (state === 'no_username' || state === 'not_joined') return { state, xp };
  if (state !== 'ranked' || !isCount(rank) || typeof tied !== 'boolean') return null;
  if ((gapToNext !== null && !isCount(gapToNext)) || (nextRank !== null && !isCount(nextRank))) return null;
  return { state, rank, xp, tied, gapToNext, nextRank };
}

function parseBoard(answer: Record<string, unknown> | null): LeaderboardResult {
  const { weekStart, startsAt, endsAt, language, rankedCount } = answer ?? {};
  const top = listOf(answer?.top, parseRow);
  const around = listOf(answer?.around, parseRow);
  const me = parseMe(answer?.me);
  if (
    !isTime(weekStart) || !isTime(startsAt) || !isTime(endsAt) || !isCount(rankedCount) ||
    (language !== 'cajun' && language !== 'kreole') || !top || !around || !me
  ) return failed(answer?.error, ['invalid_language', 'invalid_week']);
  return { ok: true, board: { weekStart, startsAt, endsAt, language, rankedCount, top, around, me } };
}

// React Native sets no time limit on a request.
const CALL_LIMIT_MS = 15000;

export function createLeaderboard(rpc: Rpc) {
  async function ask(fn: string, args: Record<string, unknown>) {
    const answer = await firstOf(invoke(rpc, fn, args), CALL_LIMIT_MS);
    return answer === 'timeout' || answer.error ? null : row(answer.data);
  }
  return {
    // At most 100 events. Sending the same event again is safe.
    async recordXp(events: XpEvent[]): Promise<RecordXpResult> {
      return parseRecordXp(await ask('record_xp', {
        events: events.map(({ clientEventId, amount, language, earnedAt }) => (
          { client_event_id: clientEventId, amount, language, earned_at: earnedAt }
        ))
      }));
    },
    async setLeaderboardOptIn(join: boolean): Promise<OptInResult> {
      return parseOptIn(await ask('set_leaderboard_opt_in', { join }));
    },
    // `weekStart` is a Monday such as '2026-12-28'. Without it, the answer is about this week.
    async getLeaderboard({ language, weekStart }: { language: Language; weekStart?: string }): Promise<LeaderboardResult> {
      return parseBoard(await ask('leaderboard', { language, week_start: weekStart ?? null }));
    }
  };
}
