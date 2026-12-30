// The real supabase-js, navigator and screens: one client for the app, and each account link answered once.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import { Platform, StyleSheet } from 'react-native';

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
