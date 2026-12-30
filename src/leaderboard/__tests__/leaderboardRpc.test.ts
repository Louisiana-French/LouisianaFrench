import { afterEach, describe, expect, it, jest } from '@jest/globals';

import { createLeaderboard, type XpEvent } from '../leaderboardRpc';

// The answers below are the ones docs/backend.md gives for each function.
const EVENT: XpEvent = {
  clientEventId: '3f0c8a52-6d0b-4a55-9a0e-1c6f2f1d7b11', amount: 150, language: 'cajun', earnedAt: '2026-12-30T18:04:05.123Z'
};
const ROW = { rank: 1, username: 'Ada_1', xp: 900, tied: false, podium: 1, activeWeek: true, isMe: false };
const RANKED = { state: 'ranked', rank: 11, xp: 150, tied: false, gapToNext: 11, nextRank: 10 };
const BOARD = {
  weekStart: '2026-12-28', startsAt: '2026-12-28T06:00:00+00:00', endsAt: '2027-01-04T06:00:00+00:00',
  language: 'cajun', rankedCount: 12, top: [ROW], around: [{ ...ROW, rank: 11, podium: null, isMe: true }], me: RANKED
};
const NETWORK = { ok: false, reason: 'network' };

function serverAnswers(data: unknown, error: { message: string } | null = null) {
  const calls: unknown[] = [];
  const leaderboard = createLeaderboard(async (fn, args) => {
    calls.push([fn, args]);
    return { data, error };
  });
  return { calls, leaderboard };
}
const recorded = (data: unknown) => serverAnswers(data).leaderboard.recordXp([EVENT]);
const joined = (data: unknown) => serverAnswers(data).leaderboard.setLeaderboardOptIn(true);
const board = (data: unknown) => serverAnswers(data).leaderboard.getLeaderboard({ language: 'cajun' });

afterEach(() => { jest.useRealTimers(); });

describe('recordXp', () => {
  it('sends the events under the names the server knows, and nothing else', async () => {
    const { calls, leaderboard } = serverAnswers({ accepted: [], duplicate: [], rejected: [] });
    await leaderboard.recordXp([{ ...EVENT, userId: 'u1', status: 'pending' } as XpEvent]);
    expect(calls).toEqual([['record_xp', {
      events: [{ client_event_id: EVENT.clientEventId, amount: 150, language: 'cajun', earned_at: EVENT.earnedAt }]
    }]]);
  });

  it('says which events were stored, stored before, or refused and why', async () => {
    const rejected = ['invalid', 'future', 'stale', 'over_event_cap', 'over_daily_cap']
      .map((reason) => ({ client_event_id: `id-${reason}`, reason }));
    expect(await recorded({ accepted: ['a'], duplicate: ['b'], rejected })).toEqual({
      ok: true,
      accepted: ['a'],
      duplicate: ['b'],
      rejected: rejected.map(({ client_event_id: clientEventId, reason }) => ({ clientEventId, reason }))
    });
  });

  it('keeps a refusal with a reason this version does not know', async () => {
    expect(await recorded({ accepted: [], duplicate: [], rejected: [{ client_event_id: 'a', reason: 'too_nice' }] }))
      .toEqual({ ok: true, accepted: [], duplicate: [], rejected: [{ clientEventId: 'a', reason: 'other' }] });
  });

  it.each(['not_signed_in', 'invalid_batch'])('passes on that the whole call was refused (%s)', async (error) => {
    expect(await recorded({ error })).toEqual({ ok: false, reason: error });
  });

  it.each([
    ['nothing', null],
    ['a text', 'accepted'],
    ['a list', []],
    ['no accepted list', { duplicate: [], rejected: [] }],
    ['no duplicate list', { accepted: [], rejected: [] }],
    ['no rejected list', { accepted: [], duplicate: [] }],
    ['an id that is not text', { accepted: [1], duplicate: [], rejected: [] }],
    ['a refusal without its id', { accepted: [], duplicate: [], rejected: [{ client_event_id: null, reason: 'invalid' }] }],
    ['a refusal without a reason', { accepted: [], duplicate: [], rejected: [{ client_event_id: 'a' }] }],
    ['an unknown error', { error: 'on_fire' }]
  ])('can be tried again after an answer that holds %s', async (_name, data) => {
    expect(await recorded(data)).toEqual(NETWORK);
  });
});

describe('setLeaderboardOptIn', () => {
  it.each([true, false])('sends the choice %s and returns what the server saved', async (join) => {
    const { calls, leaderboard } = serverAnswers({ ok: true, optedIn: join });
    expect(await leaderboard.setLeaderboardOptIn(join)).toEqual({ ok: true, optedIn: join });
    expect(calls).toEqual([['set_leaderboard_opt_in', { join }]]);
  });

  it.each(['no_username', 'not_signed_in', 'invalid'])('passes on the refusal %s', async (reason) => {
    expect(await joined({ ok: false, reason })).toEqual({ ok: false, reason });
  });

  it.each([null, {}, { ok: true }, { ok: true, optedIn: 'yes' }, { ok: false, reason: 'later' }, { ok: 'true', optedIn: true }])(
    'can be tried again after the unreadable answer %j', async (data) => {
      expect(await joined(data)).toEqual(NETWORK);
    }
  );
});

describe('getLeaderboard', () => {
  it('asks for one Language, this week unless a week is named', async () => {
    const { calls, leaderboard } = serverAnswers(BOARD);
    await leaderboard.getLeaderboard({ language: 'kreole' });
    await leaderboard.getLeaderboard({ language: 'cajun', weekStart: '2026-12-21' });
    expect(calls).toEqual([
      ['leaderboard', { language: 'kreole', week_start: null }],
      ['leaderboard', { language: 'cajun', week_start: '2026-12-21' }]
    ]);
  });

  it('returns the board, without any field this version does not know', async () => {
    expect(await board({ ...BOARD, extra: 1, top: [{ ...ROW, email: 'ada@example.com' }] })).toEqual({ ok: true, board: BOARD });
  });

  it.each([
    { state: 'guest' },
    { state: 'no_xp' },
    { state: 'no_username', xp: 0 },
    { state: 'not_joined', xp: 40 },
    RANKED,
    { ...RANKED, rank: 1, gapToNext: null, nextRank: null }
  ])('returns the caller as %j', async (me) => {
    expect(await board({ ...BOARD, me })).toEqual({ ok: true, board: { ...BOARD, me } });
  });

  it.each(['invalid_language', 'invalid_week'])('passes on the refusal %s', async (error) => {
    expect(await board({ error })).toEqual({ ok: false, reason: error });
  });

  it.each([
    ['no answer', null],
    ['an unknown error', { error: 'on_fire' }],
    ['a week that is not a date', { ...BOARD, weekStart: 'Monday' }],
    ['no start', { ...BOARD, startsAt: null }],
    ['an end that is not a time', { ...BOARD, endsAt: 'soon' }],
    ['an unknown Language', { ...BOARD, language: 'french' }],
    ['a count that is not a number', { ...BOARD, rankedCount: '12' }],
    ['no rows', { ...BOARD, top: undefined }],
    ['one bad row among good ones', { ...BOARD, top: [ROW, null] }],
    ['a bad row around the caller', { ...BOARD, around: [{ ...ROW, xp: '900' }] }],
    ...['rank', 'username', 'xp', 'tied', 'podium', 'activeWeek', 'isMe']
      .map((field): [string, unknown] => [`a row without ${field}`, { ...BOARD, top: [{ ...ROW, [field]: undefined }] }]),
    ['a fourth podium place', { ...BOARD, top: [{ ...ROW, podium: 4 }] }],
    ['no caller', { ...BOARD, me: null }],
    ['a caller in an unknown state', { ...BOARD, me: { ...RANKED, state: 'banned' } }],
    ['a caller without XP', { ...BOARD, me: { state: 'not_joined' } }],
    ...['rank', 'xp', 'tied', 'gapToNext', 'nextRank']
      .map((field): [string, unknown] => [`a ranked caller without ${field}`, { ...BOARD, me: { ...RANKED, [field]: undefined } }])
  ])('can be tried again after an answer with %s', async (_name, data) => {
    expect(await board(data)).toEqual(NETWORK);
  });
});

describe('a call that does not reach the server', () => {
  const calls = (leaderboard: ReturnType<typeof createLeaderboard>) => [
    leaderboard.recordXp([EVENT]), leaderboard.setLeaderboardOptIn(true), leaderboard.getLeaderboard({ language: 'cajun' })
  ];

  it('gives one result that can be tried again when the server reports an error', async () => {
    // Good data beside an error is not used.
    const { leaderboard } = serverAnswers({ accepted: [], duplicate: [], rejected: [] }, { message: 'Bad gateway' });
    expect(await Promise.all(calls(leaderboard))).toEqual([NETWORK, NETWORK, NETWORK]);
  });

  it('gives the same result when the call throws', async () => {
    const leaderboard = createLeaderboard(async () => { throw new TypeError('Network request failed'); });
    expect(await Promise.all(calls(leaderboard))).toEqual([NETWORK, NETWORK, NETWORK]);
  });

  it('gives the same result when no answer ever comes', async () => {
    jest.useFakeTimers();
    const results = Promise.all(calls(createLeaderboard(() => new Promise(() => {}))));
    await jest.advanceTimersByTimeAsync(15000);
    expect(await results).toEqual([NETWORK, NETWORK, NETWORK]);
  });
});
