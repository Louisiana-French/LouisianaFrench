// The real supabase-js: which session this phone keeps when answers come late or not at all.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from '@testing-library/react-native';

import { runAccountEffect } from '../../account/runAccountEffects';
import { installSupabase, LINK, settle } from '../../test/fakeSupabaseServer';
import { setupAppTests } from '../../test/setupAppTest';
import { createSupabaseIdentityConnector } from '../connector';

jest.mock('expo-secure-store', () => require('../../test/fakeSupabaseServer').mockSecureStore());
setupAppTests();

const HOUR = 3600 * 1000;
const ADA = { id: 'u1', aud: 'authenticated', email: 'ada@example.com', app_metadata: { provider: 'email' }, user_metadata: {} };
const BOB = { ...ADA, id: 'u2', email: 'bob@example.com' };
let server;
beforeEach(() => {
  server = installSupabase();
  server.user = ADA;
  server.usernames = { u1: 'Ada', u2: 'Bob' };
});
afterEach(() => server.uninstall());

async function start() {
  const connector = createSupabaseIdentityConnector();
  await settle();
  return connector;
}
const offline = () => { server.override = () => { throw new TypeError('Network request failed'); }; };
const online = () => { server.override = null; };
const stored = async () => (await AsyncStorage.getAllKeys()).some((key) => key.endsWith('auth-token'));
// Who the next start of the app finds.
async function afterRestart(connector) {
  connector.stop();
  const next = await start();
  await settle(6000);
  const identity = await next.getIdentity();
  next.stop();
  return identity && identity.id;
}
const signIn = (connector, events = []) => runAccountEffect(
  { run: 'signIn', email: 'ada@example.com', password: 'long-enough-1' }, connector.account, (event) => events.push(event)
);
// Holds the answer to one kind of call until it is let go. The answer is for whoever `user` is.
function hold(match, user) {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  server.override = async (call) => {
    if (!call.includes(match)) return null;
    server.override = null;
    await wait;
    return server.reply(200, match.includes('user') ? user : { ...server.session(), user });
  };
  return async () => { release(); await settle(); };
}

describe('an answer that comes late', () => {
  it('a slow sign-in does not replace the session of a reset link opened meanwhile', async () => {
    const connector = await start();
    await act(async () => { await connector.account.sendReset('ada@example.com'); });
    const letGo = hold('token?password', BOB);
    const slow = signIn(connector);
    await settle();
    server.codes.set('good', ADA);
    let opened;
    await act(async () => { opened = await connector.account.consumeAuthUrl(`${LINK}?code=good&type=recovery`); });
    expect(opened).toEqual({ type: 'recoveryLinkOpened' });
    await letGo();
    await slow;
    expect(await afterRestart(connector)).toBe(ADA.id);
  });

  it('a password save that lands after a new sign-in does not end or replace it', async () => {
    const connector = await start();
    await act(() => signIn(connector));
    const letGo = hold('PUT /auth/v1/user', ADA);
    const save = connector.account.updatePassword('long-enough-2');
    await settle(16000);
    expect(await save).toEqual({ ok: false, failure: 'network' });
    server.user = BOB;
    await act(() => signIn(connector));
    server.requests.length = 0;
    await letGo();
    expect(server.calls('logout')).toEqual([]);
    expect((await connector.getIdentity()).id).toBe(BOB.id);
    expect(await afterRestart(connector)).toBe(BOB.id);
  });

  it('a sign-in that ran out of time signs nobody in, and a second try is left alone', async () => {
    const connector = await start();
    const letGo = hold('token?password', BOB);
    const events = [];
    const slow = signIn(connector, events);
    await settle(16000);
    await slow;
    expect(events).toEqual([{ type: 'authSettled', result: { ok: false, failure: 'network' } }]);
    await act(() => signIn(connector, events));
    await letGo();
    expect(events[1].result).toMatchObject({ ok: true, identity: { id: ADA.id } });
    expect(server.calls('logout')).toEqual([]);
    expect(await afterRestart(connector)).toBe(ADA.id);
  });
});

describe('without network', () => {
  async function signedInEarlier(ago) {
    const connector = await start();
    await act(() => signIn(connector));
    connector.stop();
    jest.setSystemTime(Date.now() + ago);
  }

  it('an app that starts after the access token ran out still knows the learner', async () => {
    await signedInEarlier(2 * HOUR);
    offline();
    const connector = await start();
    const heard = [];
    connector.subscribe((identity) => heard.push(identity?.username ?? null));
    await settle(6000);
    expect(await connector.getIdentity()).toMatchObject({ id: 'u1', username: null });
    online();
    await settle(60 * 1000);
    expect(await connector.getIdentity()).toMatchObject({ id: 'u1', username: 'Ada' });
    expect(heard).toEqual(['Ada']);
    connector.stop();
  });

  it.each([['has run out', 2 * HOUR], ['still works', 0]])('Sign out removes the session when the access token %s', async (_name, ago) => {
    await signedInEarlier(ago);
    offline();
    const connector = await start();
    await settle(6000);
    let done = false;
    void connector.account.signOut().then(() => { done = true; });
    await settle(1000);
    expect(done).toBe(true);
    expect(await connector.getIdentity()).toBeNull();
    expect(await stored()).toBe(false);
    online();
    expect(await afterRestart(connector)).toBeNull();
  });

  it('Sign out does not wait for ever on a network that never answers', async () => {
    await signedInEarlier(0);
    const connector = await start();
    server.override = () => new Promise(() => {});
    let done = false;
    void connector.account.signOut().then(() => { done = true; });
    await settle(11000);
    expect(done).toBe(true);
    expect(await stored()).toBe(false);
  });
});
