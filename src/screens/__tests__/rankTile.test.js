// The real Session Complete, XP queue, connector and supabase-js.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';

import { createSupabaseIdentityConnector } from '../../identity/connector';
import { installSupabase, settle } from '../../test/fakeSupabaseServer';
import { renderApp } from '../../test/renderApp';
import { setupAppTests } from '../../test/setupAppTest';
import { recordStudyAndXp } from '../../utils/storage';

jest.mock('../../constants/accounts', () => ({ ACCOUNTS_RELEASED: true }));
jest.mock('expo-secure-store', () => require('../../test/fakeSupabaseServer').mockSecureStore());
setupAppTests();
jest.setTimeout(30000);

let server;
beforeEach(() => {
  jest.setSystemTime(new Date('2026-12-30T18:00:00Z'));
  server = installSupabase();
  server.usernames = { u1: 'Ada', u2: 'Bob', u3: 'Cleo', u4: 'Dan' };
  server.xp = { u1: 100, u2: 105, u3: 118, u4: 300 };
  server.onBoard = new Set(['u1', 'u2', 'u3', 'u4']);
  server.override = countXp;
});
afterEach(() => server.uninstall());

// The server counts the XP it takes.
function countXp(call, body) {
  if (!call.includes('record_xp')) return null;
  for (const { amount } of body.events) server.xp.u1 += amount;
  return server.reply(200, { accepted: body.events.map((event) => event.client_event_id), duplicate: [], rejected: [] });
}
const params = (language) => ({ lessonTitle: 'Greetings', xpEarned: 20, mistakesCount: 0, streak: 2, language });

async function start({ signedIn = true, language = 'cajun' } = {}) {
  if (signedIn) {
    const connector = createSupabaseIdentityConnector();
    expect(await connector.account.signIn('ada@example.com', 'long-enough-1')).toMatchObject({ ok: true });
    connector.stop();
  }
  const { createNavigationContainerRef } = require('@react-navigation/native');
  const navigation = createNavigationContainerRef();
  renderApp({ initialRouteName: 'Home', initialParams: { language }, navigationRef: navigation });
  await settle();
  return navigation;
}
async function finish(navigation, { xp = 20, language = 'cajun', wait } = {}) {
  await act(async () => {
    if (xp) await recordStudyAndXp(language, xp);
    navigation.navigate('LessonComplete', params(language));
  });
  await settle(wait);
}
const tile = () => screen.queryByTestId('complete-rank-tile');
const press = async (testID) => { fireEvent.press(screen.getByTestId(testID)); await settle(); };
const goHome = () => press('lesson-complete-home');

it.each([['cajun', 'Louisiana French'], ['kreole', 'Kouri-Vini']])('tells how far the learner went up on the %s board', async (language, name) => {
  const navigation = await start({ language });
  await finish(navigation, { language, xp: 1 });
  expect(tile()).toHaveTextContent(new RegExp(`^Now 4th this week${name} board · 101 XPBoard$`));
  await goHome();
  await finish(navigation, { language, xp: 20 });
  expect(tile()).toHaveTextContent(new RegExp(`^Up 2 places this weekNow 2nd on the ${name} board · 121 XPBoard$`));
  await goHome();
  await finish(navigation, { language, xp: 1 });
  expect(tile()).toHaveTextContent(/^Still 2nd this week/);
  await press('complete-rank-board');
  expect(screen.getByTestId('leaderboard-week')).toHaveTextContent(new RegExp(`^${name}`));
  await press('leaderboard-home');
  expect(screen.getByTestId('home-stats')).toBeOnTheScreen();
});

it('compares with the rank seen on the board, never with another week', async () => {
  const navigation = await start();
  await press('home-leaderboard-control');
  await press('leaderboard-home');
  await finish(navigation, { xp: 6 });
  expect(tile()).toHaveTextContent(/^Up 1 place this week/);
  await goHome();
  jest.setSystemTime(new Date('2027-01-04T18:00:00Z'));
  server.xp.u1 = 100;
  await finish(navigation, { xp: 20 });
  expect(tile()).toHaveTextContent(/^Now 2nd this week/);
});

it('says the new rank plainly when others went past', async () => {
  const navigation = await start();
  await finish(navigation, { xp: 20 });
  await goHome();
  server.xp.u2 = 400;
  await finish(navigation, { xp: 1 });
  expect(tile()).toHaveTextContent(/^Now 3rd this week/);
});

it('a learner who has not joined goes from the tile to the sheet', async () => {
  server.onBoard.delete('u1');
  const navigation = await start();
  await finish(navigation);
  expect(tile()).toHaveTextContent(/^Join the leaderboard to see your weekly rank/);
  await press('complete-rank-board');
  expect(screen.getByTestId('leaderboard-join-sheet')).toBeOnTheScreen();
  await press('leaderboard-join-cancel');
  expect(screen.queryByTestId('leaderboard-join-sheet')).toBeNull();
  await press('leaderboard-join');
  await press('leaderboard-join-confirm');
  await act(async () => navigation.goBack());
  await settle();
  expect(tile()).toHaveTextContent(/^(Now|Still) \d/);
});

it('XP earned without network counts when the learner opens the board, or pulls it, once the network is back', async () => {
  const navigation = await start();
  server.override = (call) => (call.includes('/rpc/') ? Promise.reject(new TypeError('Network request failed')) : null);
  await finish(navigation, { xp: 50 });
  expect(tile()).toBeNull();
  server.override = countXp;
  await act(async () => navigation.navigate('Leaderboard', { language: 'cajun' }));
  await settle();
  expect(screen.getByTestId('leaderboard-your-week')).toHaveTextContent(/150/);
  server.override = (call) => (call.includes('/rpc/') ? Promise.reject(new TypeError('Network request failed')) : null);
  await act(async () => { await recordStudyAndXp('cajun', 7); });
  await settle();
  server.override = countXp;
  await act(async () => { screen.getByTestId('leaderboard-scroll').props.refreshControl.props.onRefresh(); });
  await settle();
  expect(screen.getByTestId('leaderboard-your-week')).toHaveTextContent(/157/);
});

it('the board does not wait long for XP that is slow to go up, and then counts it', async () => {
  const navigation = await start();
  let release;
  server.override = (call, body) => (call.includes('record_xp') ? new Promise((resolve) => { release = () => resolve(countXp(call, body)); }) : null);
  await act(async () => { await recordStudyAndXp('cajun', 50); });
  await act(async () => navigation.navigate('Leaderboard', { language: 'cajun' }));
  await settle(3500);
  expect(screen.getByTestId('leaderboard-your-week')).toHaveTextContent(/100/);
  await act(async () => release());
  await settle();
  expect(screen.getByTestId('leaderboard-your-week')).toHaveTextContent(/150/);
});

it('a learner without a username goes from the tile to the username, then to the sheet', async () => {
  server.usernames.u1 = null;
  const navigation = await start();
  await finish(navigation);
  expect(tile()).toHaveTextContent(/^Set a username/);
  await press('complete-rank-board');
  fireEvent.changeText(screen.getByTestId('account-username'), 'Ada_L');
  await settle(1000);
  await press('account-username-save');
  expect(screen.getByTestId('leaderboard-join-sheet')).toHaveTextContent(/appear as Ada_L/);
});

it('a Guest has no tile, and asks the server nothing', async () => {
  const navigation = await start({ signedIn: false });
  await finish(navigation);
  expect(tile()).toBeNull();
  expect(server.calls('leaderboard')).toHaveLength(0);
});

it.each([
  ['the XP could not be sent', (call) => (call.includes('record_xp') ? server.reply(503, {}) : null)],
  ['the board could not be read', (call, body) => (call.includes('/leaderboard') ? server.reply(503, {}) : countXp(call, body))],
  ['the XP takes too long', (call) => (call.includes('record_xp') ? new Promise(() => {}) : null)]
])('there is no tile when %s, and Back to Home works meanwhile', async (_name, override) => {
  const navigation = await start();
  server.override = override;
  await finish(navigation, { wait: 5000 });
  expect(tile()).toBeNull();
  await goHome();
  expect(screen.getByTestId('home-stats')).toBeOnTheScreen();
  // The app gives up on that call, so the next test starts with nothing under way.
  await settle(20000);
});

it('does not compare with the rank of the learner who used the phone before', async () => {
  await AsyncStorage.setItem('lf_leaderboard_last_rank', JSON.stringify({ cajun: { learnerId: 'u9', weekStart: '2026-12-28', rank: 40 } }));
  const navigation = await start();
  await finish(navigation, { xp: 1 });
  expect(tile()).toHaveTextContent(/^Now 4th this week/);
});

it('comes within three seconds or not at all, so it never moves the button late', async () => {
  const navigation = await start();
  let answer;
  server.override = (call, body) => (call.endsWith('/leaderboard') ? new Promise((resolve) => { answer = () => resolve(null); }) : countXp(call, body));
  await finish(navigation, { wait: 3500 });
  await act(async () => answer());
  await settle();
  expect(tile()).toBeNull();
});
