// The real screens, connector and supabase-js: how a learner gets onto the board.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler } from 'react-native';

import { createSupabaseIdentityConnector } from '../../identity/connector';
import { installSupabase, settle } from '../../test/fakeSupabaseServer';
import { renderApp } from '../../test/renderApp';
import { setupAppTests } from '../../test/setupAppTest';
import { getNow } from '../../utils/clock';

jest.mock('../../constants/accounts', () => ({ ACCOUNTS_RELEASED: true }));
jest.mock('expo-secure-store', () => require('../../test/fakeSupabaseServer').mockSecureStore());
setupAppTests();
jest.setTimeout(30000);

let server;
beforeEach(() => {
  jest.setSystemTime(new Date('2026-12-30T18:00:00Z'));
  server = installSupabase();
  server.usernames = { u2: 'Bob' };
  server.xp = { u1: 620, u2: 700 };
  server.onBoard = new Set(['u2']);
});
afterEach(() => server.uninstall());

async function signIn() {
  const connector = createSupabaseIdentityConnector();
  expect(await connector.account.signIn('ada@example.com', 'long-enough-1')).toMatchObject({ ok: true });
  connector.stop();
}
async function open({ language = 'cajun', signedIn = true, username = 'Ada' } = {}) {
  if (username) server.usernames.u1 = username;
  if (signedIn) await signIn();
  renderApp({ initialRouteName: 'Leaderboard', initialParams: { language } });
  await settle();
}
const press = async (testID) => { fireEvent.press(screen.getByTestId(testID)); await settle(); };
const shows = (testID) => screen.queryByTestId(testID, { includeHiddenElements: true }) !== null;
const optIns = () => server.calls('set_leaderboard_opt_in').map(({ body }) => body.join);

it('a Guest sees the board and can create an account or sign in', async () => {
  await open({ signedIn: false });
  expect(screen.getByTestId('leaderboard-guest-card')).toHaveTextContent(/appear on the Louisiana French board/);
  expect(screen.getByTestId('leaderboard-row-1-0')).toBeOnTheScreen();
  await press('leaderboard-join');
  expect(screen.getByTestId('account-create-back')).toBeOnTheScreen();
  await press('account-create-back');
  fireEvent.press(screen.getByText('Close'));
  await settle();
  await press('leaderboard-sign-in');
  expect(screen.queryByTestId('account-create-back')).toBeNull();
  fireEvent.changeText(screen.getByTestId('account-email'), 'ada@example.com');
  fireEvent.changeText(screen.getByTestId('account-password'), 'long-enough-1');
  await press('account-submit');
  fireEvent.press(screen.getByText('Close'));
  await settle();
  expect(shows('leaderboard-guest-card')).toBe(false);
  expect(screen.getByTestId('leaderboard-not-joined')).toHaveTextContent(/Your 620 XP from this week counts/);
});

it.each(['cajun', 'kreole'])('a learner on the %s board sets a username, says yes, and is on the board', async (language) => {
  await open({ language, username: null });
  expect(screen.getByTestId('leaderboard-set-username')).toHaveTextContent(/The board shows usernames only/);
  await press('leaderboard-join');
  expect(shows('leaderboard-join-sheet')).toBe(false);
  fireEvent.changeText(screen.getByTestId('account-username'), 'Ada_L');
  await settle(1000);
  await press('account-username-save');
  expect(shows('account-modal')).toBe(false);
  expect(screen.getByTestId('leaderboard-join-sheet')).toHaveTextContent(/You'll appear as Ada_L/);
  expect(server.onBoard.has('u1')).toBe(false);
  await press('leaderboard-join-confirm');
  expect(optIns()).toEqual([true]);
  expect(shows('leaderboard-join-sheet')).toBe(false);
  expect(screen.getByTestId('leaderboard-you-row').props.accessibilityLabel).toBe('2nd, Ada_L, you, 620 XP this week, Active week badge');
  expect(screen.getByTestId('leaderboard-your-week')).toHaveTextContent(/2ndof 2 ranked.*80 XP to pass 1st/);
});

it('Skip for now goes back to the card and opens no sheet, now or for the next learner', async () => {
  await open({ username: null });
  await press('leaderboard-join');
  await press('account-username-skip');
  expect(shows('account-modal')).toBe(false);
  expect(shows('leaderboard-join-sheet')).toBe(false);
  expect(screen.getByTestId('leaderboard-set-username')).toBeOnTheScreen();
  expect(optIns()).toEqual([]);
});

it('Change in the sheet goes to the username and comes back with the new one', async () => {
  await open();
  await press('leaderboard-join');
  await press('leaderboard-join-change-username');
  fireEvent.changeText(screen.getByTestId('account-username'), 'Ada_L');
  await settle(1000);
  await press('account-username-save');
  expect(shows('account-modal')).toBe(false);
  expect(screen.getByTestId('leaderboard-join-sheet')).toHaveTextContent(/You'll appear as Ada_L/);
});

it('Not now, a tap beside the sheet and Back change nothing', async () => {
  const back = new Set();
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_type, listener) => {
    back.add(listener);
    return { remove: () => back.delete(listener) };
  });
  await open();
  for (const leave of [
    () => fireEvent.press(screen.getByTestId('leaderboard-join-cancel')),
    () => fireEvent.press(screen.getByTestId('leaderboard-join-backdrop', { includeHiddenElements: true })),
    () => expect([...back].at(-1)()).toBe(true)
  ]) {
    await press('leaderboard-join');
    expect(screen.getByTestId('leaderboard-join-sheet')).toBeOnTheScreen();
    await act(async () => leave());
    expect(shows('leaderboard-join-sheet')).toBe(false);
  }
  expect(optIns()).toEqual([]);
});

it('a screen reader starts at the title and does not reach the board behind the sheet', async () => {
  const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
  await open();
  expect(screen.getByRole('header', { name: 'Weekly Leaderboard' })).toBeOnTheScreen();
  await press('leaderboard-join');
  expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
  expect(screen.queryByRole('header', { name: 'Weekly Leaderboard' })).toBeNull();
  expect(screen.queryByTestId('leaderboard-row-1-0')).toBeNull();
  expect(screen.getByRole('header', { name: 'Join the weekly leaderboard' })).toBeOnTheScreen();
});

it('without a connection the sheet stays, says so, and Join works again', async () => {
  await open();
  await press('leaderboard-join');
  server.override = (call) => (call.includes('opt_in') ? server.reply(503, {}) : null);
  await press('leaderboard-join-confirm');
  expect(screen.getByTestId('leaderboard-join-error')).toHaveTextContent(/didn't go through/);
  server.override = null;
  await press('leaderboard-join-confirm');
  expect(shows('leaderboard-join-sheet')).toBe(false);
  expect(screen.getByTestId('leaderboard-you-row')).toBeOnTheScreen();
});

it('while the answer is not there, the sheet cannot close and Join is not sent twice', async () => {
  await open();
  await press('leaderboard-join');
  let answer;
  server.override = (call) => (call.includes('opt_in') ? new Promise((resolve) => { answer = resolve; }) : null);
  await press('leaderboard-join-confirm');
  await press('leaderboard-join-confirm');
  await press('leaderboard-join-cancel');
  expect(screen.getByTestId('leaderboard-join-sheet')).toBeOnTheScreen();
  expect(optIns()).toEqual([true]);
  await act(async () => answer(server.reply(200, { ok: false, reason: 'no_username' })));
  await settle();
  expect(shows('leaderboard-join-sheet')).toBe(false);
});

it('Continue lesson opens the Lesson that Home would open', async () => {
  server.onBoard.add('u1');
  await open();
  expect(getNow().toISOString()).toMatch(/^2026-12-30/);
  await press('leaderboard-lesson');
  expect(screen.getAllByTestId('activity-scroll').length).toBeGreaterThan(0);
});
