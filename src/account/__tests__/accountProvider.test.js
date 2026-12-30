// The real supabase-js, navigator and screens: one client for the app, and each account link answered once.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as Apple from 'expo-apple-authentication';
import * as WebBrowser from 'expo-web-browser';
import { Buffer } from 'node:buffer';
import { AppState, Platform, StyleSheet } from 'react-native';

import App from '../../../App';
import { createSupabaseIdentityConnector } from '../../identity/connector';
import { installLinks, installSupabase, LINK, settle } from '../../test/fakeSupabaseServer';
import { openHome, textOf } from '../../test/playApp';
import { setupAppTests } from '../../test/setupAppTest';
import { markLanguageSelected, recordStudyAndXp, setDefaultLanguage } from '../../utils/storage';

let mockReleased = true;
jest.mock('../../constants/accounts', () => ({
  get ACCOUNTS_RELEASED() { return mockReleased; }
}));
jest.mock('expo-secure-store', () => require('../../test/fakeSupabaseServer').mockSecureStore());
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn(), dismissBrowser: jest.fn() }));
jest.mock('@supabase/supabase-js', () => {
  const actual = jest.requireActual('@supabase/supabase-js');
  return { ...actual, createClient: jest.fn(actual.createClient) };
});
setupAppTests();
jest.setTimeout(30000);

let server;
beforeEach(() => {
  mockReleased = true;
  server = installSupabase();
  createClient.mockClear();
});
afterEach(() => server.uninstall());

async function visitDictionary(times) {
  for (let visit = 0; visit < times; visit += 1) {
    fireEvent.press(screen.getByTestId('home-dictionary-control'));
    await settle();
    fireEvent.press(screen.getByTestId('dictionary-home-button'));
    await settle();
  }
}

// An account link works only on the phone that asked for the email.
async function askForAnEmail() {
  const connector = createSupabaseIdentityConnector();
  expect(await connector.account.sendReset('ada@example.com')).toMatchObject({ ok: true });
  connector.stop();
  createClient.mockClear();
}

const windows = () => textOf('account-modal', { all: true });
const exchanges = () => server.calls('token?pkce').length;

it('visits to other screens add no client and no link listener', async () => {
  const links = installLinks();
  await openHome();
  const before = links.listeners.size;
  await visitDictionary(2);
  expect(createClient).toHaveBeenCalledTimes(1);
  expect(links.listeners.size).toBe(before);
});

it('a reset link that arrives after two visits is used once and opens one window', async () => {
  const links = installLinks();
  await askForAnEmail();
  await openHome();
  await visitDictionary(2);
  server.codes.set('good', server.user);
  await links.open(`${LINK}?code=good&type=recovery`);
  expect(windows()).toEqual([expect.stringContaining('Choose a new password')]);
  expect(exchanges()).toBe(1);
});

it('a reset link that arrives over another screen opens the window there', async () => {
  const links = installLinks();
  await askForAnEmail();
  await openHome();
  fireEvent.press(screen.getByTestId('home-dictionary-control'));
  await settle();
  server.codes.set('good', server.user);
  await links.open(`${LINK}?code=good&type=recovery`);
  expect(windows()).toEqual([expect.stringContaining('Choose a new password')]);
});

it('a link opens the window in the color of the Language in use', async () => {
  const links = installLinks();
  await askForAnEmail();
  await openHome({ language: 'kreole' });
  await setDefaultLanguage('kreole');
  server.codes.set('good', server.user);
  await links.open(`${LINK}?code=good&type=signup`);
  expect(StyleSheet.flatten(screen.getByText('Close').props.style).color).toBe('#08834C');
});

it('a confirm link that started the app is used once', async () => {
  await askForAnEmail();
  installLinks(`${LINK}?code=good&type=signup`);
  server.codes.set('good', server.user);
  await openHome();
  expect(windows()).toEqual([expect.stringContaining('Ada')]);
  fireEvent.press(screen.getByTestId('account-close'));
  await settle();
  await visitDictionary(1);
  expect(windows()).toEqual([]);
  expect(exchanges()).toBe(1);
});

it('Google sign-in on Android ends signed in after a visit to another screen', async () => {
  const os = Platform.OS;
  Platform.OS = 'android';
  try {
    const links = installLinks();
    await openHome();
    await visitDictionary(1);
    fireEvent.press(screen.getByTestId('home-pelican'));
    fireEvent.press(screen.getByTestId('about-menu-account'));
    await settle();
    WebBrowser.openAuthSessionAsync.mockImplementation(() => new Promise(() => {}));
    fireEvent.press(screen.getByTestId('account-google'));
    await settle();
    server.codes.set('google', server.user);
    await links.open(`${LINK}?code=google`);
    expect(windows()).toEqual([expect.stringContaining('Ada')]);
    expect(exchanges()).toBe(1);
  } finally {
    Platform.OS = os;
  }
});

describe('XP for the leaderboard', () => {
  const sent = () => server.calls('/rpc/record_xp').map(({ body, auth }) => ({
    amounts: body.events.map(({ amount }) => amount), withToken: auth.split('.').length === 3
  }));
  const online = (call, body) => (call.endsWith('/rpc/record_xp')
    ? server.reply(200, { accepted: body.events.map((event) => event.client_event_id), duplicate: [], rejected: [] })
    : null);
  async function award(amount) {
    await recordStudyAndXp('cajun', amount);
    await settle();
  }
  async function signIn() {
    fireEvent.press(screen.getByTestId('home-pelican'));
    fireEvent.press(screen.getByTestId('about-menu-account'));
    await settle();
    fireEvent.changeText(screen.getByTestId('account-email'), 'ada@example.com');
    fireEvent.changeText(screen.getByTestId('account-password'), 'long-enough-1');
    fireEvent.press(screen.getByTestId('account-submit'));
    await settle();
    expect(windows()).toEqual([expect.stringContaining('Ada')]);
  }

  it('waits while the learner is a Guest, goes up at sign-in, and then after each award', async () => {
    installLinks();
    server.override = online;
    await openHome();
    await award(10);
    expect(sent()).toEqual([]);
    await signIn();
    expect(sent()).toEqual([{ amounts: [10], withToken: true }]);
    await award(20);
    expect(sent().at(-1)).toEqual({ amounts: [20], withToken: true });
  });

  it('goes up at the next app start when it was earned without a network', async () => {
    installLinks();
    server.override = online;
    const { view } = await openHome();
    await signIn();
    server.override = (call) => { if (call.includes('/rpc/')) throw new TypeError('Network request failed'); };
    await award(10);
    view.unmount();
    server.requests.length = 0;
    server.override = online;
    await openHome();
    expect(sent()).toEqual([{ amounts: [10], withToken: true }]);
  });
});

describe('Apple', () => {
  async function openSignIn() {
    installLinks();
    await openHome();
    fireEvent.press(screen.getByTestId('home-pelican'));
    fireEvent.press(screen.getByTestId('about-menu-account'));
    await settle();
  }

  it('signs in through Supabase and opens the username step for a new learner', async () => {
    server.user = { ...server.user, email: 'x1@privaterelay.appleid.com', app_metadata: { provider: 'apple' } };
    server.usernames = {};
    Apple.isAvailableAsync.mockResolvedValue(true);
    Apple.signInAsync.mockResolvedValue({ identityToken: 'apple-token' });
    await openSignIn();
    fireEvent(screen.getByTestId('account-apple'), 'buttonPress');
    await settle();
    const [{ body }] = server.requests.filter(({ call }) => call.includes('token?id_token'));
    expect(body).toMatchObject({ provider: 'apple', id_token: 'apple-token', nonce: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(windows()).toEqual([expect.stringContaining('Choose a username')]);
    expect(screen.getByText('Signed in with Apple')).toBeOnTheScreen();
    fireEvent.press(screen.getByTestId('account-username-skip'));
    expect(screen.getByText('Signed in with Apple')).toBeOnTheScreen();
    expect(screen.queryByText(/privaterelay/)).toBeNull();
  });

  it('still says Signed in with Apple after the app starts again', async () => {
    server.user = { ...server.user, app_metadata: { provider: 'apple' } };
    const earlier = createSupabaseIdentityConnector();
    await earlier.account.signIn('ada@example.com', 'long-enough-1');
    earlier.stop();
    await openSignIn();
    expect(windows()).toEqual([expect.stringContaining('Ada')]);
    expect(screen.getByText('Signed in with Apple')).toBeOnTheScreen();
  });

  describe('stopped in iOS Settings', () => {
    const REVOKED = 0;
    async function openWithApple(began = 'oauth') {
      server.began = began;
      server.user = { ...server.user, app_metadata: { provider: 'apple' }, identities: [{ id: 'apple-sub', provider: 'apple' }] };
      Apple.isAvailableAsync.mockResolvedValue(true);
      Apple.getCredentialStateAsync.mockReset().mockResolvedValue(1);
      const earlier = createSupabaseIdentityConnector();
      await earlier.account.signIn('ada@example.com', 'long-enough-1');
      earlier.stop();
      const stopped = jest.fn();
      Apple.addRevokeListener.mockReturnValue({ remove: stopped });
      const listening = new Set();
      jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
        listening.add(listener);
        return { remove: () => listening.delete(listener) };
      });
      await openSignIn();
      expect(windows()).toEqual([expect.stringContaining('Ada')]);
      fireEvent.press(screen.getByTestId('account-close'));
      const change = (state) => act(async () => { for (const listener of [...listening]) listener(state); });
      return { change, stopped, reopen: async () => {
        await settle();
        fireEvent.press(screen.getByTestId('home-pelican'));
        fireEvent.press(screen.getByTestId('about-menu-account'));
        await settle();
        return windows();
      } };
    }
    const guest = [expect.stringContaining('Create an account')];

    it('the learner is a guest when the app comes back to the front', async () => {
      const { change, reopen } = await openWithApple();
      Apple.getCredentialStateAsync.mockResolvedValue(REVOKED);
      await change('background');
      expect(Apple.getCredentialStateAsync).toHaveBeenCalledTimes(1);
      await change('active');
      expect(await reopen()).toEqual(guest);
    });

    it('an open Account window goes back to Sign in', async () => {
      const { change, reopen } = await openWithApple();
      await reopen();
      Apple.getCredentialStateAsync.mockResolvedValue(REVOKED);
      await change('active');
      await settle();
      expect(windows()).toEqual(guest);
    });

    it('a learner who came back with a new password stays signed in', async () => {
      const { change, reopen } = await openWithApple('password');
      Apple.getCredentialStateAsync.mockResolvedValue(REVOKED);
      await change('active');
      expect(await reopen()).toEqual([expect.stringContaining('Ada')]);
      expect(Apple.getCredentialStateAsync).not.toHaveBeenCalled();
    });

    it('stops listening when the app closes', async () => {
      const { change, stopped } = await openWithApple();
      screen.unmount();
      expect(stopped).toHaveBeenCalledTimes(1);
      Apple.getCredentialStateAsync.mockClear();
      await change('active');
      await settle();
      expect(Apple.getCredentialStateAsync).not.toHaveBeenCalled();
    });

    it('the learner is a guest as soon as iOS tells the app', async () => {
      const { reopen } = await openWithApple();
      Apple.getCredentialStateAsync.mockResolvedValue(REVOKED);
      await act(async () => Apple.addRevokeListener.mock.lastCall[0]());
      expect(await reopen()).toEqual(guest);
    });
  });

  it('shows no button on Android', async () => {
    const os = Platform.OS;
    Platform.OS = 'android';
    Apple.isAvailableAsync.mockResolvedValue(true);
    try {
      await openSignIn();
      expect(screen.getByTestId('account-google')).toBeOnTheScreen();
      expect(screen.queryByTestId('account-apple')).toBeNull();
    } finally {
      Platform.OS = os;
    }
  });
});

describe('the real App', () => {
  beforeEach(() => markLanguageSelected());

  it('answers a launch link once, above whatever screen the app starts on', async () => {
    await askForAnEmail();
    installLinks(`${LINK}?code=good&type=recovery`);
    server.codes.set('good', server.user);
    render(<App />);
    await settle(1000);
    expect(windows()).toEqual([expect.stringContaining('Choose a new password')]);
    await settle(3500);
    expect(screen.getByTestId('home-stats', { includeHiddenElements: true })).toBeOnTheScreen();
    expect(windows()).toEqual([expect.stringContaining('Choose a new password')]);
    expect(exchanges()).toBe(1);
  });

  it('closing the app stops its client', async () => {
    installLinks();
    server.expiresIn = 100;
    const earlier = createSupabaseIdentityConnector();
    await earlier.account.signIn('ada@example.com', 'long-enough-1');
    earlier.stop();
    const view = render(<App />);
    await settle(60 * 1000);
    expect(server.calls('?refresh_token').length).toBeGreaterThan(0);
    view.unmount();
    server.requests.length = 0;
    await act(() => jest.advanceTimersByTimeAsync(10 * 60 * 1000));
    expect(server.requests).toEqual([]);
  });

  it('creates no client and answers no link while accounts are not released', async () => {
    mockReleased = false;
    const links = installLinks(`${LINK}?code=good`);
    render(<App />);
    await settle(4000);
    expect(screen.getByTestId('home-stats')).toBeOnTheScreen();
    await links.open(`${LINK}?code=good`);
    await recordStudyAndXp('cajun', 10);
    await settle();
    expect(windows()).toEqual([]);
    expect(JSON.parse(await AsyncStorage.getItem('lf_xp_queue_v1'))).toMatchObject([{ amount: 10, userId: null, status: 'pending' }]);
    expect(createClient).not.toHaveBeenCalled();
    expect(server.requests).toEqual([]);
  });
});

describe('deleting an account', () => {
  let links;
  let answer;
  async function confirmDelete() {
    links = installLinks();
    await askForAnEmail();
    await openHome();
    await press('home-pelican');
    await press('about-menu-account');
    fireEvent.changeText(screen.getByTestId('account-email'), 'ada@example.com');
    fireEvent.changeText(screen.getByTestId('account-password'), 'long-enough-1');
    await press('account-submit');
    server.override = (call) => (call.includes('delete-account') ? new Promise((resolve) => { answer = async (body, status = 200) => { await act(async () => resolve(server.reply(status, body))); await settle(); }; }) : null);
    await press('account-delete');
    fireEvent.changeText(screen.getByTestId('account-delete-input'), 'DELETE');
    await press('account-delete-confirm');
  }
  const press = async (testID) => { fireEvent.press(screen.getByTestId(testID)); await settle(); };
  const learnerIn = (auth) => JSON.parse(Buffer.from(auth.split('.')[1], 'base64url')).sub;
  const deletes = () => server.calls('delete-account').map(({ auth }) => learnerIn(auth));
  const BOB = expect.stringMatching(/Bob.*bob@example.com/);

  it.each(['in time', 'late', 'failed'])('shows and keeps the next learner, who signs in with a link meanwhile (answer: %s)', async (answers) => {
    await confirmDelete();
    server.user = { ...server.user, id: 'u2', email: 'bob@example.com' };
    server.usernames.u2 = 'Bob';
    server.codes.set('bob', server.user);
    await links.open(`${LINK}?code=bob&type=signup`);
    expect(windows()).toEqual([BOB]);
    if (answers === 'late') await settle(16000);
    await answer(...(answers === 'failed' ? [{ ok: false, failure: 'unknown' }, 500] : [{ ok: true, appleRevoked: true }]));
    expect(windows()).toEqual([BOB]);
    expect(deletes()).toEqual(['u1']);
    expect(server.calls('logout')).toEqual([]);
    await press('account-sign-out');
    expect(server.calls('logout').map(({ auth }) => learnerIn(auth))).toEqual(['u2']);
  });

  it('leaves a learner who signs in with a new-password link while the delete fails', async () => {
    await confirmDelete();
    server.user = { ...server.user, id: 'u2', email: 'bob@example.com' };
    server.codes.set('bob', server.user);
    await links.open(`${LINK}?code=bob&type=recovery`);
    await answer({ ok: false, failure: 'unknown' }, 500);
    expect(windows()).toEqual([expect.stringContaining('bob@example.com')]);
  });

  it('says so, and keeps saying so, when Apple reports the end of the link before the answer', async () => {
    server.user = { ...server.user, app_metadata: { provider: 'apple' }, identities: [{ id: 'apple-sub', provider: 'apple' }] };
    server.began = 'oauth';
    Apple.isAvailableAsync.mockResolvedValue(true);
    Apple.signInAsync.mockResolvedValue({ authorizationCode: 'code' });
    Apple.getCredentialStateAsync.mockReset().mockResolvedValue(1);
    Apple.addRevokeListener.mockReturnValue({ remove() {} });
    await confirmDelete();
    Apple.getCredentialStateAsync.mockResolvedValue(0);
    const tell = async () => { await act(async () => Apple.addRevokeListener.mock.lastCall[0]()); await settle(); };
    await tell();
    expect(windows()).toEqual([expect.stringContaining('Delete your account?')]);
    await answer({ ok: true, appleRevoked: true });
    await tell();
    expect(windows()).toEqual([expect.stringContaining('Account deleted')]);
  });

  it('is told at the next look, when it worked after the window closed', async () => {
    await confirmDelete();
    await settle(16000);
    expect(windows()).toEqual([expect.stringContaining('Delete your account?')]);
    await press('account-close');
    await answer({ ok: true });
    expect(windows()).toEqual([]);
    await press('home-pelican');
    await press('about-menu-account');
    expect(windows()).toEqual([expect.stringContaining('Account deleted')]);
    await press('account-deleted-back');
    await press('home-pelican');
    await press('about-menu-account');
    expect(windows()).toEqual([expect.stringContaining('Create an account')]);
  });
});
