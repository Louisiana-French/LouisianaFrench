// The real window, connector and supabase-js: leaving the board from Account.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import { createSupabaseIdentityConnector } from '../../identity/connector';
import { installSupabase, settle } from '../../test/fakeSupabaseServer';
import { renderApp } from '../../test/renderApp';
import { setupAppTests } from '../../test/setupAppTest';

jest.mock('../../constants/accounts', () => ({ ACCOUNTS_RELEASED: true }));
jest.mock('expo-secure-store', () => require('../../test/fakeSupabaseServer').mockSecureStore());
setupAppTests();
jest.setTimeout(30000);

let server;
beforeEach(() => {
  jest.setSystemTime(new Date('2026-12-30T18:00:00Z'));
  server = installSupabase();
  server.xp = { u1: 620 };
  server.onBoard = new Set(['u1']);
});
afterEach(() => server.uninstall());

async function openAccount({ language = 'cajun', from = 'Home', signedIn = true } = {}) {
  if (signedIn) {
    const connector = createSupabaseIdentityConnector();
    expect(await connector.account.signIn('ada@example.com', 'long-enough-1')).toMatchObject({ ok: true });
    connector.stop();
  }
  renderApp({ initialRouteName: from, initialParams: { language } });
  await settle();
  await press('home-pelican');
  await press('about-menu-account');
}
const press = async (testID) => { fireEvent.press(screen.getByTestId(testID)); await settle(); };
const place = () => screen.getByTestId('account-leaderboard-state');
const optIns = () => server.calls('set_leaderboard_opt_in').map(({ body }) => body.join);

it.each(['cajun', 'kreole'])('a learner on the board leaves in two taps, from %s', async (language) => {
  await openAccount({ language });
  expect(place()).toHaveTextContent('On the board');
  await press('account-leaderboard-leave');
  expect(screen.getByTestId('leaderboard-leave')).toHaveTextContent(/off both Language boards.*your XP and your past badges stay/);
  expect(optIns()).toEqual([]);
  await press('leaderboard-leave-confirm');
  expect(optIns()).toEqual([false]);
  expect(place()).toHaveTextContent('Not on the board');
  expect(screen.queryByTestId('leaderboard-leave')).toBeNull();
  expect(screen.queryByTestId('account-leaderboard-leave')).toBeNull();
});

it('Stay on the board changes nothing', async () => {
  await openAccount();
  await press('account-leaderboard-leave');
  await press('leaderboard-leave-cancel');
  expect(optIns()).toEqual([]);
  expect(place()).toHaveTextContent('On the board');
  expect(screen.getByTestId('account-leaderboard-leave')).toBeOnTheScreen();
});

it('a failure says so, keeps the learner on the board, and can be tried again', async () => {
  await openAccount();
  await press('account-leaderboard-leave');
  server.override = (call) => (call.includes('opt_in') ? server.reply(503, {}) : null);
  await press('leaderboard-leave-confirm');
  expect(screen.getByTestId('leaderboard-leave-error')).toHaveTextContent(/couldn't confirm/);
  expect(place()).toHaveTextContent('On the board');
  server.override = null;
  await press('leaderboard-leave-confirm');
  expect(place()).toHaveTextContent('Not on the board');
});

it('a learner who gives up after a lost answer sees that they are off the board', async () => {
  await openAccount();
  await press('account-leaderboard-leave');
  server.override = (call) => {
    if (!call.includes('opt_in')) return null;
    server.onBoard.delete('u1');
    return server.reply(503, {});
  };
  await press('leaderboard-leave-confirm');
  await press('leaderboard-leave-cancel');
  expect(place()).toHaveTextContent('Not on the board');
});

it('while it waits, it is sent once and Stay is off', async () => {
  await openAccount();
  await press('account-leaderboard-leave');
  let answer;
  server.override = (call) => (call.includes('opt_in') ? new Promise((resolve) => { answer = resolve; }) : null);
  await press('leaderboard-leave-confirm');
  await press('leaderboard-leave-confirm');
  await press('leaderboard-leave-cancel');
  expect(optIns()).toEqual([false]);
  expect(screen.getByTestId('leaderboard-leave-confirm')).toBeBusy();
  // The learner has to hear how it went.
  expect(screen.queryByTestId('account-close')).toBeNull();
  fireEvent.press(screen.getByTestId('account-backdrop', { includeHiddenElements: true }));
  expect(screen.getByTestId('account-modal')).toBeOnTheScreen();
  await act(async () => answer(server.reply(200, { ok: true, optedIn: false })));
  await settle();
  expect(place()).toHaveTextContent('Not on the board');
  expect(screen.getByTestId('account-close')).toBeOnTheScreen();
});

it('a screen reader starts at the question', async () => {
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  await openAccount();
  focus.mockClear();
  await press('account-leaderboard-leave');
  expect(focus).toHaveBeenCalledTimes(1);
  expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
});

it('says when it could not check, and checks again', async () => {
  server.override = (call) => (call.includes('leaderboard') ? server.reply(503, {}) : null);
  await openAccount();
  expect(place()).toHaveTextContent(/Couldn't check/);
  expect(screen.queryByTestId('account-leaderboard-leave')).toBeNull();
  server.override = null;
  await press('account-leaderboard-retry');
  expect(place()).toHaveTextContent('On the board');
});

it('a learner who never joined, or has no username, is not on the board; a Guest has no row', async () => {
  server.onBoard.clear();
  await openAccount();
  expect(place()).toHaveTextContent('Not on the board');
  await press('account-sign-out');
  expect(screen.queryByTestId('account-leaderboard-row')).toBeNull();
});

it('the board behind the window knows that the learner left', async () => {
  renderApp({ initialRouteName: 'Leaderboard', initialParams: { language: 'cajun' } });
  await settle();
  await press('leaderboard-sign-in');
  fireEvent.changeText(screen.getByTestId('account-email'), 'ada@example.com');
  fireEvent.changeText(screen.getByTestId('account-password'), 'long-enough-1');
  await press('account-submit');
  await press('account-leaderboard-leave');
  await press('leaderboard-leave-confirm');
  await press('account-close');
  expect(screen.getByTestId('leaderboard-not-joined')).toBeOnTheScreen();
});
