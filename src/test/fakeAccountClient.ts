import { Platform } from 'react-native';

import type { AccountClient } from '../account/accountConnector';
import type { OAuthProvider } from '../account/accountMachine';
import type { AppleSignIn } from '../account/appleSignIn';
import { getNow } from '../utils/clock';
import { fakeBoard, type FakeBoard } from './fakeBoard';

// Only builds made with EXPO_PUBLIC_E2E=1 bundle this module. `npm run check:no-e2e-fake`
// fails when this marker shows up in the production export.
export const FAKE_ACCOUNT_MARKER = 'lf-e2e-fake-account-client';

type FakeAccount = { id: string; email: string; password: string; username: string | null; confirmed: boolean; provider: 'email' | OAuthProvider; requested?: string };

const GOOGLE_EMAIL = 'google.learner@example.com';
const APPLE_EMAIL = 'e2e-learner@privaterelay.appleid.com';
// Named outcomes are chosen by the email's local part, so a walkthrough picks one by typing it.
const OFFLINE = { name: 'AuthRetryableFetchError', message: 'Network request failed' };
const SLOW_SAVE_MS = 20000;
const outcome = (email: string) => email.split('@')[0];

// 24 learners, so that a learner with little XP is far below the top ten.
const NEIGHBOURS = [
  ['Ti_Jean', 1240], ['bayou_belle', 1105], ['Nonc_Pierre', 980], ['cocodrie', 980], ['Marie_Claire', 860], ['lagniappe22', 745],
  ['Boudreaux', 690], ['Evangeline', 612], ['gator_gumbo', 540], ['Pistache', 488], ['Theophile', 460], ['fais_dodo', 431],
  ['Clotile', 402], ['Alcide', 377], ['Zydeco_Zoe', 350], ['Mamou_Max', 331], ['Celestine', 318], ['Remy', 301], ['Mamere_Lou', 280],
  ['crawfish_kid', 262], ['Acadie', 241], ['Octave', 200], ['Bernadette', 95], ['Justin_W', 12]
] as const;

export function createFakeAccount() {
  let nextId = 1;
  let session: { access_token: string; user: { id: string; email: string; app_metadata: { provider: string }; user_metadata: { requested_username?: string } } } | null = null;
  const accounts = new Map<string, FakeAccount>();
  const add = (email: string, fields: Partial<FakeAccount> = {}) => {
    const created: FakeAccount = { id: `e2e-learner-${nextId++}`, email, password: '', username: null, confirmed: true, provider: 'email', ...fields };
    accounts.set(email, created);
    return created;
  };
  const signedIn = (found: FakeAccount) => {
    session = { access_token: FAKE_ACCOUNT_MARKER, user: { id: found.id, email: found.email, app_metadata: { provider: found.provider }, user_metadata: { requested_username: found.requested } } };
    return { data: { session, user: session.user }, error: null };
  };
  const current = () => [...accounts.values()].find((found) => found.id === session?.user.id);
  const failed = (error: { code?: string; message?: string }) => ({ data: { session: null }, error });
  const board: FakeBoard = {
    usernames: Object.fromEntries(NEIGHBOURS.map(([name]) => [name, name])), onBoard: new Set(NEIGHBOURS.map(([name]) => name)),
    xp: Object.fromEntries(NEIGHBOURS)
  };
  const learner = add('learner@example.com', { password: 'password1', username: 'Ada_E2E' });
  board.xp[learner.id] = 287;

  const client: AccountClient = {
    auth: {
      async signInWithPassword({ email, password }) {
        if (outcome(email) === 'offline') return failed(OFFLINE);
        const found = accounts.get(email);
        if (!found || found.password !== password) return failed({ code: 'invalid_credentials' });
        if (!found.confirmed) return failed({ code: 'email_not_confirmed' });
        return signedIn(found);
      },
      async signUp({ email, password, options }) {
        if (outcome(email) === 'offline') return failed(OFFLINE);
        if (accounts.has(email)) return failed({ code: 'user_already_exists' });
        add(email, { password, confirmed: false, requested: options?.data.requested_username });
        return { data: { session: null, user: null }, error: null };
      },
      async resetPasswordForEmail(email) {
        return { error: outcome(email) === 'offline' ? OFFLINE : null };
      },
      async resend({ email }) {
        return { error: outcome(email) === 'offline' ? OFFLINE : null };
      },
      async updateUser({ password }) {
        const found = current();
        if (!found) return failed({ message: 'Auth session missing' });
        if (outcome(found.email) === 'slow') await new Promise((resolve) => setTimeout(resolve, SLOW_SAVE_MS));
        found.password = password;
        return { data: { user: session?.user }, error: null };
      },
      async signInWithOAuth({ options }) {
        return { data: { url: `${options.redirectTo}?code=${encodeURIComponent(GOOGLE_EMAIL)}` }, error: null };
      },
      async signInWithIdToken({ token }) {
        return signedIn(accounts.get(token) ?? add(token, { provider: 'apple' }));
      },
      // The code in a fake link is the email it was sent to.
      async exchangeCodeForSession(code) {
        const found = accounts.get(code) ?? add(code, { provider: code === GOOGLE_EMAIL ? 'google' : 'email' });
        found.confirmed = true;
        return signedIn(found);
      },
      async getSession() {
        return { data: { session } };
      },
      async signOut() {
        session = null;
        return { error: null };
      }
    },
    functions: {
      async invoke() {
        const found = current();
        if (!found) return { data: { ok: false, failure: 'notSignedIn' }, error: null };
        accounts.delete(found.email);
        session = null;
        // Nobody asks Apple here, so the account stays linked and the app says how to finish.
        return { data: found.provider === 'apple' ? { ok: true, appleRevoked: false } : { ok: true }, error: null };
      }
    },
    async rpc(fn, args) {
      if (fn === 'record_xp') {
        const events = args.events as { client_event_id: string; amount: number }[];
        const me = current();
        if (me) board.xp[me.id] = events.reduce((sum, { amount }) => sum + amount, board.xp[me.id] ?? 0);
        return { data: { accepted: events.map((event) => event.client_event_id), duplicate: [], rejected: [] }, error: null };
      }
      if (fn === 'leaderboard') {
        for (const { id, username } of accounts.values()) board.usernames[id] = username;
        return { data: fakeBoard(board, current()?.id ?? null, args.language, getNow()), error: null };
      }
      if (fn === 'set_leaderboard_opt_in') {
        const me = current();
        if (!me?.username) return { data: { ok: false, reason: me ? 'no_username' : 'not_signed_in' }, error: null };
        if (args.join) board.onBoard.add(me.id);
        else board.onBoard.delete(me.id);
        return { data: { ok: true, optedIn: args.join }, error: null };
      }
      if (fn !== 'check_username' && fn !== 'set_username') return { data: null, error: { message: `no fake for ${fn}` } };
      const name = String(args.proposed ?? args.candidate);
      const taken = [...accounts.values()].some((found) => found.username === name && found !== current());
      if (fn === 'check_username') return { data: { status: taken ? 'taken' : 'available' }, error: null };
      const found = current();
      if (!found) return { data: null, error: { message: 'not signed in' } };
      if (taken) return { data: { ok: false, reason: 'taken' }, error: null };
      found.username = name;
      return { data: { ok: true, username: name }, error: null };
    },
    from: () => ({
      select: () => ({
        eq: (_column, id) => ({
          maybeSingle: async () => ({ data: { username: [...accounts.values()].find((found) => found.id === id)?.username ?? null } })
        })
      })
    })
  };
  // Simulators have no Apple account to sign in with, so the fake answers for Apple's sheet.
  const apple: AppleSignIn = {
    available: async () => Platform.OS === 'ios',
    signIn: async () => ({ token: APPLE_EMAIL, nonce: '' }),
    authorize: async () => 'e2e-code',
    stopped: async () => false,
    onRevoked: () => () => {}
  };
  return { client, apple, openBrowser: async (url: string) => ({ url }) };
}
