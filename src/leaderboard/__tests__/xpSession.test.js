// The real supabase-js under the XP queue: whose XP it is when the network is slow or gone.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from '@testing-library/react-native';
import { Buffer } from 'node:buffer';

import { createSupabaseIdentityConnector } from '../../identity/connector';
import { installSupabase, settle } from '../../test/fakeSupabaseServer';
import { setupAppTests } from '../../test/setupAppTest';
import { logXp, startSendingXp } from '../xpQueue';

jest.mock('expo-secure-store', () => require('../../test/fakeSupabaseServer').mockSecureStore());
setupAppTests();

const HOUR = 3600 * 1000;
let server;
let ended = [];
beforeEach(() => {
  server = installSupabase();
  server.usernames = { u1: 'Ada', u2: 'Bob' };
});
afterEach(async () => {
  for (const end of ended) end();
  ended = [];
  await settle(20000);
  server.uninstall();
});

const whose = (auth) => JSON.parse(Buffer.from(auth.split('.')[1], 'base64url')).sub;
const sent = () => server.calls('record_xp').map(({ auth, body }) => [whose(auth), body.events.map(({ amount }) => amount)]);
const logged = async () => JSON.parse(await AsyncStorage.getItem('lf_xp_queue_v1')).map(({ amount, userId, status }) => [amount, userId, status]);
const award = async (amount) => { void logXp('cajun', amount, new Date()); await settle(); };
const answer = (extra) => {
  server.override = async (call, body) => (await extra?.(call, body)) ?? (call.includes('record_xp')
    ? server.reply(200, { accepted: body.events.map((event) => event.client_event_id ?? event.clientEventId), duplicate: [], rejected: [] }) : null);
};

function start() {
  const connector = createSupabaseIdentityConnector();
  const stop = startSendingXp(connector);
  ended.push(() => { stop(); connector.stop(); });
  return connector;
}
async function signedInEarlier(ago) {
  answer();
  const connector = createSupabaseIdentityConnector();
  await act(() => connector.account.signIn('ada@example.com', 'long-enough-1'));
  connector.stop();
  jest.setSystemTime(Date.now() + ago);
}

it('XP earned after a start without network is the learner’s, and goes up when the network is back', async () => {
  await signedInEarlier(2 * HOUR);
  server.override = () => { throw new TypeError('Network request failed'); };
  start();
  await award(10);
  expect(await logged()).toEqual([[10, 'u1', 'pending']]);
  await settle(6 * 60 * 1000);
  server.requests.length = 0;
  answer();
  await settle(60 * 1000); // supabase-js renews the session.
  await award(20);
  expect(sent()).toEqual([['u1', [10, 20]]]);
  expect(await logged()).toEqual([[10, 'u1', 'sent'], [20, 'u1', 'sent']]);
});

it('XP is the learner’s at once, while the username is still loading', async () => {
  await signedInEarlier(0);
  answer((call) => (call.includes('profiles') ? new Promise(() => {}) : null));
  start();
  await award(10);
  expect(await logged()).toEqual([[10, 'u1', 'sent']]);
});

it('a renewal that never answers does not stop the sending for ever', async () => {
  await signedInEarlier(2 * HOUR);
  let wait = true;
  let letGo;
  const held = new Promise((resolve) => { letGo = resolve; });
  answer(async (call) => { if (wait && call.includes('refresh_token')) await held; return null; });
  start();
  await award(10);
  await settle(16 * 1000);
  expect(sent()).toEqual([]);
  wait = false;
  letGo();
  await settle(6 * 60 * 1000);
  await award(20);
  expect(sent()).toEqual([['u1', [10, 20]]]);
});

it('one learner’s XP is never sent with the session of the next', async () => {
  await signedInEarlier(0);
  answer((call) => (call.includes('record_xp') ? server.reply(503, {}) : null));
  const connector = start();
  await award(10);
  expect(await logged()).toEqual([[10, 'u1', 'pending']]);
  await settle(6 * 60 * 1000);
  server.requests.length = 0;
  // Bob's session is there before his username, so the Identity is still Ada's.
  server.user = { ...server.user, id: 'u2', email: 'bob@example.com' };
  answer((call) => (call.includes('profiles') ? new Promise(() => {}) : null));
  void connector.account.signIn('bob@example.com', 'long-enough-1');
  await settle(1000);
  expect(await connector.getLearnerId()).toBe('u1');
  expect(await connector.getSessionUserId()).toBe('u2');
  await award(20);
  expect(sent()).toEqual([]);
});

it('after Sign out the XP is a Guest’s, and the next learner’s own after that', async () => {
  await signedInEarlier(0);
  const connector = start();
  await settle();
  await connector.account.signOut();
  await award(10);
  server.user = { ...server.user, id: 'u2', email: 'bob@example.com' };
  await act(() => connector.account.signIn('bob@example.com', 'long-enough-1'));
  await award(20);
  expect((await logged()).map(([amount, userId]) => [amount, userId])).toEqual([[10, null], [20, 'u2']]);
});
