import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import type { RecordXpResult, XpEvent } from '../leaderboardRpc';
import { lastXpSent, logXp, startSendingXp, weeklyXp, type XpSender } from '../xpQueue';

const LOG = 'lf_xp_queue_v1';
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-30T18:00:00.000Z'); // Wednesday. The week started on Monday at 06:00 UTC.
const MONDAY = Date.parse('2026-12-28T06:00:00.000Z');

type Saved = { clientEventId: string; amount: number; language: string; earnedAt: string; userId: string | null; status: string; reason?: string };
type Answer = (events: XpEvent[]) => RecordXpResult | Promise<RecordXpResult>;

const idle = () => jest.advanceTimersByTimeAsync(0);
const log = async (): Promise<Saved[]> => JSON.parse((await AsyncStorage.getItem(LOG)) ?? '[]');
const statuses = async () => (await log()).map(({ amount, userId, status }) => [amount, userId, status]);
const saveLog = (events: Saved[]) => AsyncStorage.setItem(LOG, JSON.stringify(events));

let made = 0;
const event = (fields: Partial<Saved> = {}): Saved => ({
  clientEventId: `event-${made += 1}`, amount: 10, language: 'cajun', earnedAt: NOW.toISOString(), userId: 'ada', status: 'pending', ...fields
});

const stored: Answer = (events) => ({ ok: true, accepted: events.map((one) => one.clientEventId), duplicate: [], rejected: [] });
const offline: Answer = () => ({ ok: false, reason: 'network' });

let stop = () => {};
// A connector whose learner, session and server the test can change.
function connect(learner: string | null, answer: Answer = stored) {
  const phone = {
    learner, session: learner, answer, batches: [] as XpEvent[][],
    amounts: () => phone.batches.map((batch) => batch.map(({ amount }) => amount)),
    start() {
      stop();
      const sender: XpSender = {
        getLearnerId: async () => phone.learner,
        getSessionUserId: async () => phone.session,
        leaderboard: { recordXp: async (events) => { phone.batches.push(events); return phone.answer(events); } }
      };
      stop = startSendingXp(sender);
      return idle();
    },
    signIn(next: string | null) {
      phone.learner = next;
      phone.session = next;
      return phone.start();
    }
  };
  return phone;
}
const award = async (amount: number, earnedAt = new Date()) => { void logXp('cajun', amount, earnedAt); await idle(); };

let warned: jest.SpiedFunction<typeof console.warn>;
beforeEach(async () => {
  await AsyncStorage.clear();
  jest.useFakeTimers({ now: NOW });
  warned = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  stop();
  await idle();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('the XP log', () => {
  it('keeps one event for each award, with its own id, Language and time', async () => {
    void logXp('cajun', 150, NOW);
    void logXp('kreole', 1, new Date(NOW.getTime() + 1000));
    await idle();

    const [first, second] = await log();
    expect(first).toEqual({
      clientEventId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
      amount: 150, language: 'cajun', earnedAt: '2026-12-30T18:00:00.000Z', userId: null, status: 'pending'
    });
    expect(second).toMatchObject({ amount: 1, language: 'kreole', earnedAt: '2026-12-30T18:00:01.000Z' });
    expect(second.clientEventId).not.toBe(first.clientEventId);
  });

  it('keeps every award when several are made at once', async () => {
    for (const amount of [1, 2, 3, 4]) void logXp('cajun', amount, NOW);
    await idle();
    expect((await log()).map(({ amount }) => amount)).toEqual([1, 2, 3, 4]);
  });

  it('drops events older than 14 days, whatever became of them', async () => {
    const old = new Date(NOW.getTime() - 14 * DAY - 1).toISOString();
    const lastDay = new Date(NOW.getTime() - 14 * DAY).toISOString();
    await saveLog([event({ earnedAt: old }), event({ earnedAt: old, status: 'sent' }), event({ amount: 2, earnedAt: lastDay })]);
    await award(3);
    expect((await log()).map(({ amount }) => amount)).toEqual([2, 3]);
  });

  it('holds 2,000 events and drops the oldest first', async () => {
    await saveLog(Array.from({ length: 2000 }, (_, index) => event({ amount: index + 1 })));
    await award(5000);
    const amounts = (await log()).map(({ amount }) => amount);
    expect(amounts).toHaveLength(2000);
    expect([amounts[0], amounts.at(-1)]).toEqual([2, 5000]);
    expect(warned).toHaveBeenCalledWith('The XP log is full', '1 oldest dropped');
  });

  it.each(['{', '"text"', '{"a":1}', 'null'])('starts again when the saved log is %s', async (raw) => {
    await AsyncStorage.setItem(LOG, raw);
    await award(7);
    expect(await statuses()).toEqual([[7, null, 'pending']]);
  });

  it('keeps the good events of a log that also holds bad ones', async () => {
    const bad = [null, 'text', { ...event(), amount: '10' }, { ...event(), language: 'french' }, { ...event(), earnedAt: 'today' },
      { ...event(), userId: 5 }, { ...event(), status: 'lost' }, { ...event(), clientEventId: undefined }];
    await AsyncStorage.setItem(LOG, JSON.stringify([...bad, event({ amount: 42 })]));
    const phone = connect('ada');
    await phone.start();
    expect(phone.amounts()).toEqual([[42]]);
    await award(7);
    expect((await log()).map(({ amount }) => amount)).toEqual([42, 7]);
  });

  it('gives up quietly when the phone cannot read or store the log, and never empties it', async () => {
    await saveLog([event({ amount: 1, userId: null })]);
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('disk'));
    await award(2);
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('full'));
    await award(3);
    expect((await log()).map(({ amount }) => amount)).toEqual([1]);
    expect(warned.mock.calls.map(([message]) => message)).toEqual(Array(2).fill('XP could not be logged for the leaderboard'));
    await award(4);
    expect((await log()).map(({ amount }) => amount)).toEqual([1, 4]);
  });
});

describe('sending', () => {
  it('sends what waits at app start, and each award after it, once', async () => {
    await saveLog([event({ amount: 1 })]);
    const phone = connect('ada');
    await phone.start();
    await award(2);
    await award(3);
    expect(phone.amounts()).toEqual([[1], [2], [3]]);
    expect(await statuses()).toEqual([[1, 'ada', 'sent'], [2, 'ada', 'sent'], [3, 'ada', 'sent']]);
  });

  it('sends nothing while nobody is signed in', async () => {
    const phone = connect(null);
    await phone.start();
    await award(5);
    expect(phone.batches).toEqual([]);
    expect(await statuses()).toEqual([[5, null, 'pending']]);
  });

  it('settles stored, repeated and refused events, and sends none of them again', async () => {
    const waiting = [event({ amount: 1 }), event({ amount: 2 }), event({ amount: 3 })];
    await saveLog(waiting);
    const phone = connect('ada', ([a, b, c]) => ({
      ok: true, accepted: [a.clientEventId], duplicate: [b.clientEventId], rejected: [{ clientEventId: c.clientEventId, reason: 'stale' }]
    }));
    await phone.start();
    await phone.start();
    expect(phone.amounts()).toEqual([[1, 2, 3]]);
    expect(await log()).toEqual([
      { ...waiting[0], status: 'sent' }, { ...waiting[1], status: 'sent' }, { ...waiting[2], status: 'rejected', reason: 'stale' }
    ]);
    expect(warned.mock.calls).toEqual([['Some XP does not count on the board', 'stale']]);
  });

  it('keeps an event that the answer does not mention', async () => {
    await saveLog([event({ amount: 1 })]);
    const phone = connect('ada', () => ({ ok: true, accepted: [], duplicate: [], rejected: [] }));
    await phone.start();
    expect(phone.batches).toHaveLength(1);
    expect(await statuses()).toEqual([[1, 'ada', 'pending']]);
  });

  it('sends at most 100 events in one call', async () => {
    await saveLog(Array.from({ length: 250 }, (_, index) => event({ amount: index + 1 })));
    const phone = connect('ada');
    await phone.start();
    expect(phone.batches.map((batch) => batch.length)).toEqual([100, 100, 50]);
    expect(new Set(phone.amounts().flat()).size).toBe(250);
    expect((await log()).every(({ status }) => status === 'sent')).toBe(true);
  });

  it('keeps the batches that were stored when a later one fails', async () => {
    await saveLog(Array.from({ length: 150 }, () => event()));
    const phone = connect('ada', (events) => (phone.batches.length === 1 ? stored(events) : offline(events)));
    await phone.start();
    expect(phone.batches.map((batch) => batch.length)).toEqual([100, 50]);
    expect((await log()).filter(({ status }) => status === 'pending')).toHaveLength(50);
  });

  it('makes one call for triggers that come together, then sends what arrived meanwhile', async () => {
    await saveLog([event({ amount: 1 })]);
    let answer = () => {};
    const phone = connect('ada', (events) => new Promise((resolve) => { answer = () => resolve(stored(events)); }));
    await phone.start();
    await award(2);
    await phone.start();
    expect(phone.amounts()).toEqual([[1]]);
    answer();
    await idle();
    expect(phone.amounts()).toEqual([[1], [2]]);
    answer();
    await idle();
    expect(phone.amounts()).toEqual([[1], [2]]);
    expect(await statuses()).toEqual([[1, 'ada', 'sent'], [2, 'ada', 'sent']]);
  });
});

describe('trying again', () => {
  it('keeps the events after a failure and sends them on a later award, after a growing wait', async () => {
    const phone = connect('ada', offline);
    await phone.start();
    await award(1);
    expect(phone.batches).toHaveLength(1);

    const waits = [];
    for (let failure = 1; failure <= 6; failure += 1) {
      let seconds = 0;
      while (phone.batches.length === failure) {
        await jest.advanceTimersByTimeAsync(10 * 1000);
        seconds += 10;
        await award(1);
      }
      waits.push(seconds);
    }
    expect(waits).toEqual([30, 60, 120, 240, 300, 300]);

    phone.answer = stored;
    await jest.advanceTimersByTimeAsync(300 * 1000);
    await award(9);
    expect((await log()).every(({ status }) => status === 'sent')).toBe(true);
    // The next failure starts from the short wait again.
    phone.answer = offline;
    await award(1);
    const calls = phone.batches.length;
    await jest.advanceTimersByTimeAsync(30 * 1000);
    await award(1);
    expect(phone.batches).toHaveLength(calls + 1);
  });

  it('does not wait after a new start', async () => {
    const phone = connect('ada', offline);
    await phone.start();
    await award(1);
    phone.answer = stored;
    await phone.start();
    expect(await statuses()).toEqual([[1, 'ada', 'sent']]);
  });

  it('treats a thrown error like any other failure', async () => {
    const phone = connect('ada', () => { throw new Error('broken'); });
    await phone.start();
    await award(1);
    expect(warned.mock.calls.map(([message]) => message)).toEqual(['XP could not be sent']);
    phone.answer = stored;
    await jest.advanceTimersByTimeAsync(30 * 1000);
    await award(2);
    expect(phone.amounts()).toEqual([[1], [1, 2]]);
  });

  it('sends an event again when its answer could not be stored', async () => {
    await saveLog([event({ amount: 1 })]);
    const phone = connect('ada');
    jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('full'));
    await phone.start();
    await phone.start();
    expect(phone.amounts()).toEqual([[1], [1]]);
    expect(await statuses()).toEqual([[1, 'ada', 'sent']]);
  });
});

describe('two learners on one phone', () => {
  it('never sends one learner’s XP while the other is signed in', async () => {
    const phone = connect('ada', offline);
    await phone.start();
    await award(1);
    phone.answer = stored;
    phone.batches.length = 0;

    await phone.signIn('beau');
    await award(2);
    expect(phone.amounts()).toEqual([[2]]);
    expect(await statuses()).toEqual([[1, 'ada', 'pending'], [2, 'beau', 'sent']]);

    await phone.signIn('ada');
    expect(phone.amounts()).toEqual([[2], [1]]);
  });

  it('holds XP back while the session is already another learner’s', async () => {
    const phone = connect('ada');
    await phone.start();
    phone.session = 'beau';
    await award(1);
    expect(phone.batches).toEqual([]);
    expect(await statuses()).toEqual([[1, 'ada', 'pending']]);
  });

  it('stops between two batches when the learner changes', async () => {
    await saveLog(Array.from({ length: 150 }, () => event()));
    const phone = connect('ada', (events) => { phone.session = 'beau'; return stored(events); });
    await phone.start();
    expect(phone.batches.map((batch) => batch.length)).toEqual([100]);
  });

  it('does not make the next learner wait for a failure of the one who left', async () => {
    await saveLog([event({ amount: 1, userId: 'ada' }), event({ amount: 2, userId: 'beau' })]);
    let fail = () => {};
    const phone = connect('ada', () => new Promise((resolve) => { fail = () => resolve({ ok: false, reason: 'network' }); }));
    await phone.start();
    phone.answer = stored;
    await phone.signIn('beau');
    fail();
    await idle();
    expect(phone.amounts()).toEqual([[1], [2]]);
  });
});

describe('XP a Guest earned', () => {
  const guest = (amount: number, earnedAt: number) => event({ amount, userId: null, earnedAt: new Date(earnedAt).toISOString() });

  it('goes to the first learner who signs in, only this week’s, and only once', async () => {
    await saveLog([guest(1, MONDAY - 1), guest(2, MONDAY), guest(3, NOW.getTime())]);
    const phone = connect(null);
    await phone.start();
    await phone.signIn('ada');
    expect(phone.amounts()).toEqual([[2, 3]]);

    await phone.signIn(null);
    await award(4);
    await phone.signIn('ada');
    await phone.signIn('beau');
    expect(phone.amounts()).toEqual([[2, 3]]);
    expect(await statuses()).toEqual([[1, null, 'pending'], [2, 'ada', 'sent'], [3, 'ada', 'sent'], [4, null, 'pending']]);
  });

  it.each([
    ['an ordinary week', '2027-01-04T06:00:00.000Z'],
    ['the week the clocks go forward', '2027-03-15T05:00:00.000Z'],
    ['the week the clocks go back', '2027-11-08T06:00:00.000Z']
  ])('from Sunday 23:59:59 stays behind on Monday 00:00:01, after %s', async (_name, monday) => {
    const start = Date.parse(monday);
    jest.setSystemTime(start + 1000);
    await saveLog([guest(1, start - 1000), guest(2, start)]);
    const phone = connect('ada');
    await phone.start();
    expect(phone.amounts()).toEqual([[2]]);
  });

  it('is claimed even when there is none, so later Guest XP stays on the phone', async () => {
    const phone = connect('ada');
    await phone.start();
    await phone.signIn(null);
    await award(5);
    await phone.signIn('ada');
    expect(phone.batches).toEqual([]);
  });

  it('stays with the first learner when the sending fails', async () => {
    await saveLog([guest(1, NOW.getTime())]);
    const phone = connect('ada', offline);
    await phone.start();
    phone.answer = stored;
    phone.batches.length = 0;
    await phone.signIn('beau');
    expect(phone.batches).toEqual([]);
    await phone.signIn('ada');
    expect(phone.amounts()).toEqual([[1]]);
  });

  it('can still be claimed after a failed write, and does not stop the learner’s own XP', async () => {
    await saveLog([guest(1, NOW.getTime()), event({ amount: 2 })]);
    const phone = connect('ada');
    // Every write of the log fails; a small one beside it would still fit.
    const multiSet = jest.mocked(AsyncStorage.multiSet);
    const store = multiSet.getMockImplementation() as typeof AsyncStorage.multiSet;
    multiSet.mockImplementation(async (pairs) => {
      if (pairs.some(([key]) => key === LOG)) throw new Error('full');
      await store(pairs);
    });
    await phone.start();
    expect(phone.amounts()).toEqual([[2]]);
    multiSet.mockImplementation(store);
    await phone.start();
    expect(phone.amounts()).toEqual([[2], [1, 2]]);
  });
});

it('a phone that cannot name its learner logs the XP as a Guest’s', async () => {
  const phone = connect('ada');
  await phone.start();
  stop();
  stop = startSendingXp({
    getLearnerId: () => Promise.reject(new Error('keystore')),
    getSessionUserId: async () => null,
    leaderboard: { recordXp: async (events) => stored(events) }
  });
  await award(6);
  expect(await statuses()).toEqual([[6, null, 'pending']]);
});

it('a failure from before a restart does not hold up the same connector', async () => {
  let fail: (result: RecordXpResult) => void = () => {};
  let calls = 0;
  const connector: XpSender = {
    getLearnerId: async () => 'ada',
    getSessionUserId: async () => 'ada',
    leaderboard: { recordXp: (events) => ((calls += 1) === 1 ? new Promise((resolve) => { fail = resolve; }) : Promise.resolve(stored(events))) }
  };
  await saveLog([event()]);
  startSendingXp(connector)();
  const before = startSendingXp(connector);
  await idle();
  before();
  stop = startSendingXp(connector);
  fail({ ok: false, reason: 'network' });
  await idle();
  expect(calls).toBe(2);
  expect((await log()).map(({ status }) => status)).toEqual(['sent']);
});

describe('XP of this week on this device', () => {
  it('counts pending, sent, rejected and Guest XP of one Language since Monday 00:00 Central', async () => {
    await saveLog([
      event({ amount: 1, earnedAt: new Date(MONDAY - 1).toISOString() }),
      event({ amount: 2, earnedAt: new Date(MONDAY).toISOString() }),
      event({ amount: 4, status: 'sent' }), event({ amount: 8, status: 'rejected' }), event({ amount: 16, userId: null }),
      event({ amount: 32, language: 'kreole' })
    ]);
    expect(await weeklyXp('cajun', NOW)).toBe(30);
    expect(await weeklyXp('kreole', NOW)).toBe(32);
    expect(await weeklyXp('cajun', new Date(MONDAY - 1))).toBe(1);
    expect(await weeklyXp('cajun', new Date(MONDAY + 7 * DAY))).toBe(0);
  });

  it('leaves out XP from a day that has not come, earned while the clock was ahead', async () => {
    await saveLog([event({ amount: 500, earnedAt: new Date(NOW.getTime() + 11 * DAY).toISOString() }), event({ amount: 5 })]);
    expect(await weeklyXp('cajun', NOW)).toBe(5);
  });

  // The clocks change on Sunday 2027-03-14 and 2027-11-07.
  it.each([['2027-03-15T05:00:00Z'], ['2027-11-08T06:00:00Z']])('starts again at %s', async (monday) => {
    const start = Date.parse(monday);
    await saveLog([event({ amount: 3, earnedAt: new Date(start - 1).toISOString() })]);
    expect(await weeklyXp('cajun', new Date(start - 1))).toBe(3);
    expect(await weeklyXp('cajun', new Date(start))).toBe(0);
  });

  it('includes XP whose write has not finished', async () => {
    void logXp('cajun', 10, NOW);
    await idle();
    void logXp('cajun', 5, NOW);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(await weeklyXp('cajun', NOW)).toBe(15);
  });
});

it('tells when the last XP is on the server, also for XP earned while other XP is being sent', async () => {
  let release = () => {};
  const phone = connect('ada', (events) => new Promise((resolve) => { release = () => resolve(stored(events) as RecordXpResult); }));
  phone.start();
  await idle();
  void logXp('cajun', 1, NOW);
  await idle();
  void logXp('cajun', 2, NOW);
  let sent: boolean | 'not yet' = 'not yet';
  void lastXpSent().then((answer) => { sent = answer; });
  await idle();
  release();
  await idle();
  expect(phone.amounts()).toEqual([[1], [2]]);
  expect(sent).toBe('not yet');
  release();
  await idle();
  expect(sent).toBe(true);
  phone.answer = offline;
  void logXp('cajun', 3, NOW);
  expect(await lastXpSent()).toBe(false);
});
