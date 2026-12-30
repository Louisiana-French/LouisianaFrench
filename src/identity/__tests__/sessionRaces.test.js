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
const signUp = (connector, events = []) => runAccountEffect(
  { run: 'signUp', email: 'ada@example.com', password: 'long-enough-1', username: null }, connector.account, (event) => events.push(event)
);
const signIn = (connector, events = []) => runAccountEffect(
  { run: 'signIn', email: 'ada@example.com', password: 'long-enough-1' }, connector.account, (event) => events.push(event)
);
// Holds the first answer to one kind of call until it is let go. The answer is for whoever `user` is.
// With `body`, the answer has begun and only its body is late.
function hold(match, user, part = 'all') {
  let release;
  let held = false;
  const wait = new Promise((resolve) => { release = resolve; });
  const before = server.override;
  server.override = async (call, sent) => {
    if (held || !call.includes(match)) return before?.(call, sent);
    held = true;
    const answer = match === 'profiles' ? server.reply(200, [{ username: 'Ada' }])
      : match === 'set_username' ? server.reply(200, { ok: true, username: 'Ada_1' }) : server.reply(200, match.includes('PUT') ? user : { ...server.session(), user });
    if (part === 'all') await wait;
    return { ...answer, text: async () => { await wait; return answer.text(); }, json: async () => { await wait; return answer.json(); } };
  };
  return async () => { release(); await settle(); };
}
async function askForReset(connector) {
  await act(async () => { await connector.account.sendReset('ada@example.com'); });
}
const openLink = (connector, code) => connector.account.consumeAuthUrl(`${LINK}?code=${code}&type=recovery`);

describe('an answer that comes late', () => {
  it('a slow sign-in does not replace the session of a reset link opened meanwhile', async () => {
    const connector = await start();
    await askForReset(connector);
    const letGo = hold('token?password', BOB);
    const slow = signIn(connector);
    await settle();
    server.codes.set('good', ADA);
    let opened;
    await act(async () => { opened = await openLink(connector, 'good'); });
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

  it.each([
    ['sign-in', signIn, 'token?password', 'all'],
    ['sign-in whose answer has begun', signIn, 'token?password', 'body'],
    ['sign-up', signUp, 'signup', 'all']
  ])('a %s that ran out of time signs nobody in', async (_name, begin, call, part) => {
    const connector = await start();
    const letGo = hold(call, BOB, part);
    const events = [];
    void begin(connector, events);
    await settle(16000);
    expect(events).toEqual([{ type: 'authSettled', result: { ok: false, failure: 'network' } }]);
    await letGo();
    expect(await stored()).toBe(false);
    expect(await connector.getIdentity()).toBeNull();
  });

  it.each(['oauth', 'recovery'])('a %s exchange that ran out of time signs nobody in, sent or not', async (kind) => {
    const connector = await start();
    await askForReset(connector);
    const letGo = hold('token?pkce', BOB);
    server.codes.set('late', BOB);
    const opened = connector.account.consumeAuthUrl(`${LINK}?code=late${kind === 'recovery' ? '&type=recovery' : ''}`);
    await settle(16000);
    expect((await opened).type).toBe('linkFailed');
    await letGo();
    expect(await stored()).toBe(false);
  });

  it('a link that waits for supabase-js to start is not sent once it ran out of time', async () => {
    const first = await start();
    await act(() => signIn(first));
    await askForReset(first);
    first.stop();
    jest.setSystemTime(Date.now() + 2 * HOUR);
    const letGo = hold('token?refresh_token', ADA);
    const connector = await start();
    server.codes.set('late', ADA);
    const opened = openLink(connector, 'late');
    await settle(16000);
    expect((await opened).failure).toBe('linkOffline');
    server.user = BOB;
    void signIn(connector);
    await settle(6000);
    await letGo();
    await settle(6000);
    expect(server.calls('token?pkce')).toEqual([]);
    expect(await afterRestart(connector)).toBe(BOB.id);
  });

  it('a link that waits for supabase-js to start does not replace a sign-in that began after it', async () => {
    const first = await start();
    await act(() => signIn(first));
    await askForReset(first);
    first.stop();
    jest.setSystemTime(Date.now() + 2 * HOUR);
    const letGo = hold('token?refresh_token', ADA);
    const connector = await start();
    server.codes.set('waits', ADA);
    const waiting = openLink(connector, 'waits');
    await settle(2000);
    server.user = BOB;
    void signIn(connector);
    await settle(6000);
    await letGo();
    await settle(6000);
    expect(server.calls('token?pkce')).toEqual([]);
    expect(await waiting).toBeNull(); // The window goes on showing Bob.
    expect((await connector.getIdentity()).id).toBe(BOB.id);
    expect(await afterRestart(connector)).toBe(BOB.id);
  });

  it('a slow profile does not make a sign-in late, or stop a link opened meanwhile', async () => {
    const connector = await start();
    await askForReset(connector);
    const letProfileGo = hold('profiles', null);
    const letSignInGo = hold('token?password', BOB);
    const events = [];
    void signIn(connector, events);
    await settle(12000);
    await letSignInGo();
    const letLinkGo = hold('token?pkce', ADA);
    const opened = openLink(connector, 'good');
    await settle(6000);
    expect(events).toEqual([{ type: 'authSettled', result: expect.objectContaining({ ok: true }) }]);
    await letLinkGo();
    await letProfileGo();
    expect(await opened).toEqual({ type: 'recoveryLinkOpened' });
    await settle(6000);
    expect((await connector.getIdentity()).id).toBe(ADA.id);
    expect(await afterRestart(connector)).toBe(ADA.id);
  });

  it('opening a used reset link again leaves a password save alone', async () => {
    const connector = await start();
    await act(() => signIn(connector));
    const letGo = hold('PUT /auth/v1/user', ADA);
    const save = connector.account.updatePassword('long-enough-2');
    await settle(1000);
    let opened;
    await act(async () => { opened = await openLink(connector, 'used'); });
    expect(opened).toMatchObject({ type: 'linkFailed', failure: 'linkExpired' });
    await letGo();
    expect(await save).toMatchObject({ ok: true });
    expect(await afterRestart(connector)).toBe(ADA.id);
  });

  it.each([
    ['sign-in', signIn, 'token?password', 'all'],
    ['sign-in whose answer has begun', signIn, 'token?password', 'body'],
    ['sign-up', signUp, 'signup', 'all']
  ])('a second try after a %s that ran out of time is left alone', async (_name, begin, call, part) => {
    const connector = await start();
    const letGo = hold(call, BOB, part);
    const events = [];
    void begin(connector, events);
    await settle(16000);
    await act(() => signIn(connector, events));
    await letGo();
    expect(events[1].result).toMatchObject({ ok: true, identity: { id: ADA.id } });
    expect(server.calls('logout')).toEqual([]);
    expect(await afterRestart(connector)).toBe(ADA.id);
  });

  it.each([
    ['sign-in', 'token?password', (connector) => signIn(connector)],
    ['link', 'token?pkce', (connector) => openLink(connector, 'first')]
  ])('a %s that runs out of time while a newer link is on its way leaves that link alone', async (_name, call, begin) => {
    const connector = await start();
    await askForReset(connector);
    const letFirstGo = hold(call, BOB);
    void begin(connector);
    await settle(10000);
    await askForReset(connector);
    const letSecondGo = hold('token?pkce', ADA);
    const opened = openLink(connector, 'second');
    await settle(6000);
    const letLogoutGo = hold('logout', ADA);
    await letFirstGo();
    await letSecondGo();
    await letLogoutGo();
    expect(await opened).toEqual({ type: 'recoveryLinkOpened' });
    expect(await afterRestart(connector)).toBe(ADA.id);
  });

  it('a sign-in that lands while a newer link is on its way leaves that link alone', async () => {
    const connector = await start();
    await askForReset(connector);
    const letSignInGo = hold('token?password', BOB);
    void signIn(connector);
    await settle(1000);
    const letLinkGo = hold('token?pkce', ADA);
    const opened = openLink(connector, 'good');
    await settle(1000);
    await letSignInGo();
    await letLinkGo();
    expect(await opened).toEqual({ type: 'recoveryLinkOpened' });
    expect(await afterRestart(connector)).toBe(ADA.id);
  });

  it('a password save that lands while a new sign-in is on its way does not end it', async () => {
    const connector = await start();
    await act(() => signIn(connector));
    const letSaveGo = hold('PUT /auth/v1/user', ADA);
    void connector.account.updatePassword('long-enough-2');
    await settle(16000);
    const letSignInGo = hold('token?password', BOB);
    void signIn(connector);
    await settle();
    const letLogoutGo = hold('logout', ADA);
    await letSaveGo();
    await letSignInGo();
    await letLogoutGo();
    expect(await afterRestart(connector)).toBe(BOB.id);
  });

  it('the profile of an older sign-in does not change who is signed in', async () => {
    const connector = await start();
    await askForReset(connector);
    const letProfileGo = hold('profiles', null);
    const letSignInGo = hold('token?password', BOB);
    void signIn(connector);
    await settle(1000);
    await letSignInGo();
    server.codes.set('good', ADA);
    await act(async () => { await openLink(connector, 'good'); });
    await settle();
    await letProfileGo();
    expect((await connector.getIdentity()).id).toBe(ADA.id);
    connector.stop();
  });

  it('a username that is saved late is not given to the next learner', async () => {
    const connector = await start();
    await act(() => signIn(connector));
    const letGo = hold('set_username', null);
    const saved = connector.account.setUsername('Ada_1');
    await settle(1000);
    await connector.account.signOut();
    server.user = BOB;
    await act(() => signIn(connector));
    await letGo();
    expect(await saved).toEqual({ ok: true, username: 'Ada_1' });
    expect((await connector.getIdentity()).username).toBe('Bob');
    connector.stop();
  });

  it('a username that is slow to save does not hold a sign-up', async () => {
    const connector = await start();
    hold('signup', ADA, 'none')();
    hold('set_username', null);
    const events = [];
    void runAccountEffect({ run: 'signUp', email: 'ada@example.com', password: 'long-enough-1', username: 'Ada_1' },
      connector.account, (event) => events.push(event));
    await settle(7000);
    expect(events[0].result).toMatchObject({ ok: true, usernameFailed: { reason: 'network' }, requestedUsername: 'Ada_1' });
    connector.stop();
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

  it('the username that comes back is not given to the next learner', async () => {
    await signedInEarlier(2 * HOUR);
    offline();
    const connector = await start();
    await settle(6000);
    online();
    server.requests.length = 0;
    let letGo;
    const wait = new Promise((resolve) => { letGo = resolve; });
    server.override = async (call) => {
      if (!call.includes('profiles')) return null;
      await wait;
      return server.reply(200, [{ username: 'Ada' }]);
    };
    for (let i = 0; i < 60 && !server.calls('profiles').length; i += 1) await settle(1000);
    expect(server.calls('profiles')).not.toEqual([]);
    server.override = null;
    server.user = BOB;
    server.usernames = { u1: 'Ada', u2: null };
    await act(() => signIn(connector));
    letGo();
    await settle();
    expect(await connector.getIdentity()).toMatchObject({ id: BOB.id, username: null });
    connector.stop();
  });

  it('Delete account says the network is gone and keeps the learner signed in', async () => {
    await signedInEarlier(2 * HOUR);
    offline();
    const connector = await start();
    // supabase-js has stopped trying to renew it.
    await settle(40 * 1000);
    const events = [];
    void runAccountEffect({ run: 'deleteAccount' }, connector.account, (event) => events.push(event));
    await settle(16000);
    expect(events).toEqual([{ type: 'deleteSettled', result: { ok: false, failure: 'network' } }]);
    expect((await connector.getIdentity()).id).toBe(ADA.id);
    expect(await stored()).toBe(true);
    connector.stop();
  });

  it.each([['has run out', 2 * HOUR], ['is about to run out', HOUR - 60 * 1000], ['still works', 0]])('Sign out removes the session when the access token %s', async (_name, ago) => {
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

  it('a renewal that was on its way does not undo Sign out', async () => {
    await signedInEarlier(2 * HOUR);
    const letGo = hold('token?refresh_token', ADA);
    const connector = await start();
    await connector.account.signOut();
    await letGo();
    await settle(40 * 1000);
    expect(await stored()).toBe(false);
    expect(await afterRestart(connector)).toBeNull();
  });

  it('a renewal that was on its way does not replace the next learner', async () => {
    await signedInEarlier(2 * HOUR);
    const letGo = hold('token?refresh_token', ADA);
    const connector = await start();
    await connector.account.signOut();
    server.user = BOB;
    void signIn(connector);
    await settle(6000);
    await letGo();
    await settle(40 * 1000);
    expect(await afterRestart(connector)).toBe(BOB.id);
  });

  it('a renewal that is being saved does not undo Sign out', async () => {
    await signedInEarlier(2 * HOUR);
    const store = require('expo-secure-store');
    let save = () => {};
    const write = store.setItemAsync.getMockImplementation();
    store.setItemAsync.mockImplementationOnce(async (...entry) => {
      await new Promise((resolve) => { save = resolve; });
      return write(...entry);
    });
    const connector = await start();
    void connector.account.signOut();
    await settle();
    save();
    await settle(1000);
    expect(await stored()).toBe(false);
  });

  it('signing in again after Sign out keeps the session when the clock of the phone is an hour ahead', async () => {
    const connector = await start();
    await act(() => signIn(connector));
    await connector.account.signOut();
    server.expiresIn = -600;
    void signIn(connector);
    await settle(1000);
    expect(server.calls('token?refresh_token')).not.toEqual([]);
    await settle(6000);
    expect((await connector.getIdentity()).id).toBe(ADA.id);
    expect(await stored()).toBe(true);
    connector.stop();
  });

  it('a tab that signed out before leaves the session alone when another tab signed in and renews it', async () => {
    const realChannel = global.BroadcastChannel;
    global.document = {}; // supabase-js talks to other tabs in a browser only.
    const tabs = new Set();
    global.BroadcastChannel = class {
      constructor() { tabs.add(this); this.heard = []; }
      addEventListener(_type, listener) { this.heard.push(listener); }
      removeEventListener() {}
      postMessage(data) { for (const tab of tabs) if (tab !== this) for (const listener of tab.heard) void listener({ data }); }
      close() { tabs.delete(this); }
    };
    try {
      const first = await start();
      await act(() => signIn(first));
      await first.account.signOut();
      const second = await start();
      server.expiresIn = 100;
      await act(() => signIn(second));
      server.requests.length = 0;
      await settle(60 * 1000);
      expect(server.calls('token?refresh_token')).not.toEqual([]);
      expect(await stored()).toBe(true);
      first.stop();
      second.stop();
    } finally {
      global.BroadcastChannel = realChannel;
      delete global.document;
    }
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

it('keeps the session under the name that supabase-js gives it, so an update signs nobody out', async () => {
  const connector = await start();
  await act(() => signIn(connector));
  expect((await AsyncStorage.getAllKeys()).filter((key) => key.includes('auth-token'))).toContain('sb-project-auth-token');
  connector.stop();
});
