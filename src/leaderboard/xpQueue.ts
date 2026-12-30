import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';

import { getNow } from '../utils/clock';
import { warn } from '../utils/warn';
import { centralWeekStart } from './centralWeek';
import type { Language, RecordXpResult, XpEvent, XpRejection } from './leaderboardRpc';

const LOG_KEY = 'lf_xp_queue_v1';
const GUEST_XP_CLAIMED_KEY = 'lf_guest_xp_claimed';
const MAX_EVENTS = 2000;
// Older XP can no longer count: the server takes 7 days, and a week on the device is shorter.
const KEPT_MS = 14 * 24 * 60 * 60 * 1000;
const BATCH_SIZE = 100;
const FIRST_RETRY_MS = 30 * 1000;
const LONGEST_RETRY_MS = 5 * 60 * 1000;

// `userId` is null for XP a Guest earned.
type LoggedXp = XpEvent & { userId: string | null; status: 'pending' | 'sent' | 'rejected'; reason?: XpRejection };

// The part of the Identity connector that sending needs.
export type XpSender = {
  getLearnerId(): Promise<string | null>;
  getSessionUserId(): Promise<string | null>;
  leaderboard: { recordXp(events: XpEvent[]): Promise<RecordXpResult> };
};

function isLoggedXp(value: unknown): value is LoggedXp {
  if (!value || typeof value !== 'object') return false;
  const { clientEventId, amount, language, earnedAt, userId, status } = value as Partial<Record<keyof LoggedXp, unknown>>;
  return typeof clientEventId === 'string' && typeof amount === 'number' &&
    (language === 'cajun' || language === 'kreole') &&
    typeof earnedAt === 'string' && !Number.isNaN(Date.parse(earnedAt)) &&
    (userId === null || typeof userId === 'string') &&
    (status === 'pending' || status === 'sent' || status === 'rejected');
}

async function readLog(): Promise<LoggedXp[]> {
  const raw = await AsyncStorage.getItem(LOG_KEY);
  if (!raw) return [];
  try {
    const saved: unknown = JSON.parse(raw);
    if (!Array.isArray(saved)) throw new TypeError('Not a list');
    return saved.filter(isLoggedXp);
  } catch (error) {
    warn('The XP log was unreadable and starts again')(error);
    return [];
  }
}

function trimmed(log: LoggedXp[]): LoggedXp[] {
  const oldest = getNow().getTime() - KEPT_MS;
  const recent = log.filter(({ earnedAt }) => Date.parse(earnedAt) >= oldest);
  const extra = recent.length - MAX_EVENTS;
  if (extra > 0) warn('The XP log is full')(`${extra} oldest dropped`);
  return recent.slice(-MAX_EVENTS);
}

// One read and write of the log at a time, so that no change is lost.
let lastTurn: Promise<unknown> = Promise.resolve();
function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const turn = lastTurn.then(task);
  lastTurn = turn.catch(() => undefined);
  return turn;
}

function changeLog(change: (log: LoggedXp[]) => LoggedXp[]): Promise<void> {
  return inTurn(async () => AsyncStorage.setItem(LOG_KEY, JSON.stringify(trimmed(change(await readLog())))));
}

// The first sign-in on this device takes this week's Guest XP. Nothing a Guest earns later is ever sent.
function claimGuestXp(userId: string): Promise<void> {
  return inTurn(async () => {
    if (await AsyncStorage.getItem(GUEST_XP_CLAIMED_KEY)) return;
    const weekStart = centralWeekStart(getNow()).getTime();
    const log = (await readLog()).map((event) => (
      event.userId === null && Date.parse(event.earnedAt) >= weekStart ? { ...event, userId } : event
    ));
    // Both or neither, so that a failed write cannot give the same XP to a second account.
    await AsyncStorage.multiSet([[LOG_KEY, JSON.stringify(trimmed(log))], [GUEST_XP_CLAIMED_KEY, 'true']]);
  });
}

// False when there is something left to send later.
async function sendPending(sender: XpSender): Promise<boolean> {
  const userId = await sender.getLearnerId();
  if (!userId) return true;
  await claimGuestXp(userId).catch(warn('Guest XP could not be claimed'));
  const pending = (await inTurn(readLog)).filter((event) => event.status === 'pending' && event.userId === userId);
  for (let start = 0; start < pending.length; start += BATCH_SIZE) {
    // At a sign-in the session changes before the Identity does, and the server goes by the session.
    if ((await sender.getSessionUserId()) !== userId) return false;
    const result = await sender.leaderboard.recordXp(pending.slice(start, start + BATCH_SIZE));
    if (!result.ok) return false;
    const answers = new Map<string, Pick<LoggedXp, 'status' | 'reason'>>();
    for (const id of [...result.accepted, ...result.duplicate]) answers.set(id, { status: 'sent' });
    for (const { clientEventId, reason } of result.rejected) answers.set(clientEventId, { status: 'rejected', reason });
    await changeLog((log) => log.map((event) => ({ ...event, ...answers.get(event.clientEventId) })));
    const reasons = new Set(result.rejected.map(({ reason }) => reason));
    if (reasons.size) warn('Some XP does not count on the board')([...reasons].join(', '));
  }
  return true;
}

// All XP earned on this device since Monday 00:00 Central, sent or not, so it works for Guests and without network.
export async function weeklyXp(language: Language, now: Date): Promise<number> {
  const weekStart = centralWeekStart(now).getTime();
  // XP earned while the phone's clock was ahead would count again each week until that day.
  const thisWeek = (await inTurn(readLog)).filter(({ language: of, earnedAt }) => (
    of === language && Date.parse(earnedAt) >= weekStart && Date.parse(earnedAt) <= now.getTime()
  ));
  return thisWeek.reduce((sum, { amount }) => sum + amount, 0);
}

// Null while accounts are off. Then XP is only logged.
let sender: XpSender | null = null;
let sending = false;
let askedAgain = false;
let failures = 0;
let retryAt = 0;

// True when all XP that can count is on the server.
let running: Promise<boolean> = Promise.resolve(false);
function send(): Promise<boolean> {
  askedAgain = true;
  if (!sending) running = sendAll();
  return running;
}

async function sendAll(): Promise<boolean> {
  let allSent = false;
  sending = true;
  while (askedAgain && sender && performance.now() >= retryAt) {
    askedAgain = false;
    const from = sender;
    const done = await sendPending(from).catch((error) => {
      warn('XP could not be sent')(error);
      return false;
    });
    // A failure of the learner who just left does not hold up the next one.
    if (from !== sender) continue;
    allSent = done;
    failures = done ? 0 : failures + 1;
    retryAt = done ? 0 : performance.now() + Math.min(FIRST_RETRY_MS * 2 ** (failures - 1), LONGEST_RETRY_MS);
  }
  sending = false;
  return allSent;
}

// For a learner who looks at the board: it must not wait for the pause after a failure, as after a time without network.
export function sendWaitingXp(): Promise<boolean> {
  retryAt = 0;
  return send();
}

// Called at app start and whenever another learner signs in. Returns the way to stop.
export function startSendingXp(next: XpSender): () => void {
  // A new object each time, so that send() can tell one start from the next.
  const started = { ...next };
  sender = started;
  failures = 0;
  retryAt = 0;
  void send();
  return () => {
    if (sender === started) sender = null;
  };
}

let lastLogged: Promise<boolean> = Promise.resolve(false);

// True once the last XP earned is on the server, false when it is not or could not be sent.
export const lastXpSent = () => lastLogged;

// Nobody has to wait for this. The XP is already saved, so a failure here costs only its place on the board.
export function logXp(language: Language, amount: number, earnedAt: Date): Promise<boolean> {
  lastLogged = log(language, amount, earnedAt);
  return lastLogged;
}

async function log(language: Language, amount: number, earnedAt: Date): Promise<boolean> {
  try {
    const userId = (await sender?.getLearnerId().catch(() => null)) ?? null;
    const event: LoggedXp = {
      clientEventId: randomUUID(), amount, language, earnedAt: earnedAt.toISOString(), userId, status: 'pending'
    };
    await changeLog((log) => [...log, event]);
  } catch (error) {
    warn('XP could not be logged for the leaderboard')(error);
    return false;
  }
  return send();
}
