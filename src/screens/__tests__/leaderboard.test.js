import AsyncStorage from '@react-native-async-storage/async-storage';
import { jest } from '@jest/globals';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { AppState, StyleSheet, View } from 'react-native';

import { renderApp } from '../../test/renderApp';
import { settle } from '../../test/playApp';
import { setupAppTests } from '../../test/setupAppTest';

const NOW = new Date('2026-12-30T18:00:00Z');
const mockGetLeaderboard = jest.fn();
const mockListeners = new Set();
let mockIdentity = null;

jest.mock('../../constants/accounts', () => ({ ACCOUNTS_RELEASED: true }));
jest.mock('../../identity/connector', () => ({
  createSupabaseIdentityConnector: () => ({
    getIdentity: async () => mockIdentity,
    getLearnerId: async () => mockIdentity?.id ?? null,
    getSessionUserId: async () => mockIdentity?.id ?? null,
    subscribe(listener) { mockListeners.add(listener); return () => mockListeners.delete(listener); },
    stop() {},
    account: {
      bind() {}, consumeAuthUrl: async () => null,
      appleAvailable: async () => false, checkAppleLink: async () => false, onAppleRevoked: () => () => {}
    },
    leaderboard: { getLeaderboard: (query) => mockGetLeaderboard(query), recordXp: async () => ({ ok: false, reason: 'network' }) }
  })
}));
setupAppTests();
beforeEach(async () => {
  await AsyncStorage.clear();
  jest.setSystemTime(NOW);
  mockGetLeaderboard.mockReset();
  mockListeners.clear();
  mockIdentity = { id: 'me', email: 'ada@example.com', username: 'LoganD', provider: 'email' };
});

const row = (rank, username, xp, more = {}) => ({
  rank, username, xp, tied: false, podium: rank <= 3 ? rank : null, activeWeek: xp >= 500, isMe: false, ...more
});
const TOP = [
  row(1, 'Ti_Jean', 1240), row(2, 'bayou_belle', 1105), row(3, 'Nonc_Pierre', 980, { tied: true }), row(3, 'cocodrie', 980, { tied: true }),
  row(5, 'Marie_Claire', 860), row(6, 'lagniappe22', 745), row(7, 'Boudreaux', 690), row(8, 'Evangeline', 612), row(9, 'gator_gumbo', 540), row(10, 'Pistache', 488)
];
const board = (more = {}) => ({
  ok: true,
  board: {
    weekStart: '2026-12-28', startsAt: '2026-12-28T06:00:00Z', endsAt: '2027-01-04T06:00:00Z', language: 'cajun',
    rankedCount: 61, top: TOP, around: [], me: { state: 'no_xp' }, ...more
  }
});
const AROUND = [row(22, 'Remy', 318), row(23, 'Mamere_Lou', 301), row(24, 'LoganD', 287, { isMe: true }), row(25, 'crawfish_kid', 270), row(26, 'Acadie', 255)];

async function open(answer, language = 'cajun') {
  mockGetLeaderboard.mockResolvedValue(answer);
  renderApp({ initialRouteName: 'Leaderboard', initialParams: { language } });
  await settle();
}
const rows = () => screen.getAllByTestId(/^leaderboard-(row-|you-row)/).map((one) => one.props.accessibilityLabel);
const fill = (testID) => StyleSheet.flatten(within(screen.getByTestId(testID)).getAllByText(/^\d+$/)[0].parent.parent.props.style);

it('shows the week, the time that is left and every row once', async () => {
  await open(board({ around: AROUND, me: { state: 'ranked', rank: 24, xp: 287, tied: false, gapToNext: 15, nextRank: 23 } }));
  expect(mockGetLeaderboard).toHaveBeenCalledWith({ language: 'cajun' });
  expect(screen.getByTestId('leaderboard-week')).toHaveTextContent('Louisiana French · Dec 28 – Jan 3');
  expect(screen.getByTestId('leaderboard-reset-pill')).toHaveTextContent(/Resets Mon 12:00 AM CT · 4d 12h left/);
  expect(rows()).toEqual([
    '1st, Ti_Jean, 1,240 XP this week, Active week badge', '2nd, bayou_belle, 1,105 XP this week, Active week badge',
    'Tied for 3rd, Nonc_Pierre, 980 XP this week, Active week badge', 'Tied for 3rd, cocodrie, 980 XP this week, Active week badge',
    '5th, Marie_Claire, 860 XP this week, Active week badge', '6th, lagniappe22, 745 XP this week, Active week badge',
    '7th, Boudreaux, 690 XP this week, Active week badge', '8th, Evangeline, 612 XP this week, Active week badge',
    '9th, gator_gumbo, 540 XP this week, Active week badge', '10th, Pistache, 488 XP this week',
    '22nd, Remy, 318 XP this week', '23rd, Mamere_Lou, 301 XP this week', '24th, LoganD, you, 287 XP this week',
    '25th, crawfish_kid, 270 XP this week', '26th, Acadie, 255 XP this week'
  ]);
  expect(screen.getByTestId('leaderboard-around')).toHaveTextContent(/Ranks 22–26/);
  await act(() => jest.advanceTimersByTimeAsync(60 * 60 * 1000));
  expect(screen.getByTestId('leaderboard-reset-pill')).toHaveTextContent(/4d 11h left/);
});

it('goes on without a header when the learner is 11th', async () => {
  await open(board({ around: [row(11, 'LoganD', 470, { isMe: true }), row(12, 'Remy', 318)] }));
  expect(screen.queryByTestId('leaderboard-around')).toBeNull();
  expect(rows().slice(-2)).toEqual(['11th, LoganD, you, 470 XP this week', '12th, Remy, 318 XP this week']);
});

it('keeps the podium circle on the learner’s own row, and never uses Review gold', async () => {
  await open(board({ top: [row(1, 'Ti_Jean', 1240), row(2, 'LoganD', 1105, { isMe: true }), row(3, 'Remy', 20), row(4, 'Lou', 10)] }), 'kreole');
  expect(fill('leaderboard-row-1-0')).toMatchObject({ backgroundColor: '#FDE68A', borderColor: '#A16207', borderWidth: 2 });
  expect(fill('leaderboard-you-row')).toMatchObject({ backgroundColor: '#E8EDF3', borderColor: '#64748B' });
  expect(fill('leaderboard-row-3-2')).toMatchObject({ backgroundColor: '#F8D9BF', borderColor: '#B45309' });
  expect(fill('leaderboard-row-4-3').borderColor).toBeUndefined();
  expect(StyleSheet.flatten(screen.getByTestId('leaderboard-you-row').props.style).backgroundColor).toBe('#E7F5EE');
  expect(StyleSheet.flatten(screen.getByText('You').props.style).backgroundColor).toBe('#08834C');
  const fills = screen.UNSAFE_getAllByType(View).map((one) => StyleSheet.flatten(one.props.style)?.backgroundColor);
  expect(fills).toContain('#FDE68A');
  expect(fills).not.toContain('#FFCD00');
});

it('never cuts a name', async () => {
  const long = 'Marie_Therese_Lagnia';
  await open(board({ top: [row(1, long, 5)] }));
  expect(screen.getByText(long).props.numberOfLines).toBeUndefined();
});

it('says that nobody is there yet, without the legend', async () => {
  await open(board({ top: [], rankedCount: 0 }));
  expect(screen.getByTestId('leaderboard-empty')).toBeOnTheScreen();
  expect(screen.queryByTestId('leaderboard-legend')).toBeNull();
  expect(screen.queryByTestId('leaderboard-board')).toBeNull();
});

it('shows that it loads, then an error, then the board after Try again', async () => {
  let answer;
  mockGetLeaderboard.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
  renderApp({ initialRouteName: 'Leaderboard', initialParams: { language: 'cajun' } });
  await settle();
  expect(screen.getByTestId('leaderboard-loading')).toBeOnTheScreen();
  await act(async () => answer({ ok: false, reason: 'network' }));
  expect(screen.getByTestId('leaderboard-error')).toHaveTextContent(/Couldn't load the board/);
  expect(screen.queryByTestId('leaderboard-loading')).toBeNull();
  mockGetLeaderboard.mockResolvedValue(board());
  fireEvent.press(screen.getByTestId('leaderboard-retry'));
  await settle();
  expect(screen.queryByTestId('leaderboard-error')).toBeNull();
  expect(rows()).toHaveLength(10);
});

it('keeps the board when an update fails, and says so', async () => {
  await open(board());
  mockGetLeaderboard.mockResolvedValue({ ok: false, reason: 'network' });
  const { refreshControl } = screen.getByTestId('leaderboard-scroll').props;
  await act(async () => { refreshControl.props.onRefresh(); });
  expect(screen.getByTestId('leaderboard-error')).toHaveTextContent(/Couldn't update the board/);
  expect(rows()).toHaveLength(10);
  expect(screen.getByTestId('leaderboard-scroll').props.refreshControl.props.refreshing).toBe(false);
});

it('reads the board again when the week ends and when the app comes back', async () => {
  const listeners = new Set();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  });
  await open(board({ endsAt: '2026-12-30T19:00:00Z' }));
  mockGetLeaderboard.mockClear();
  mockGetLeaderboard.mockResolvedValue(board({ top: [] }));
  await act(() => jest.advanceTimersByTimeAsync(59 * 60 * 1000));
  expect(mockGetLeaderboard).not.toHaveBeenCalled();
  await act(() => jest.advanceTimersByTimeAsync(61 * 1000));
  expect(mockGetLeaderboard).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('leaderboard-empty')).toBeOnTheScreen();
  await act(async () => { for (const listener of listeners) listener('active'); });
  expect(mockGetLeaderboard).toHaveBeenCalledTimes(2);
});

it('does not show one learner’s board to the next, and drops an answer that comes late', async () => {
  await open(board({ around: [row(11, 'LoganD', 470, { isMe: true })] }));
  let late;
  mockGetLeaderboard.mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
  await act(async () => { for (const listener of mockListeners) listener({ ...mockIdentity, id: 'bob', username: 'Bob' }); });
  expect(screen.queryByTestId('leaderboard-you-row')).toBeNull();
  expect(screen.getByTestId('leaderboard-loading')).toBeOnTheScreen();
  await act(async () => { for (const listener of mockListeners) listener(null); });
  expect(rows()).toHaveLength(11);
  await act(async () => late({ ok: false, reason: 'network' }));
  expect(screen.queryByTestId('leaderboard-error')).toBeNull();
});

it('lets a learner report a username, on a board with learners', async () => {
  await open(board());
  fireEvent.press(within(screen.getByTestId('leaderboard-report')).getByRole('button', { name: 'Report a bug' }));
  await settle();
  expect(screen.getByTestId('bug-report-sheet')).toBeOnTheScreen();
  screen.unmount();
  await open(board({ top: [], rankedCount: 0 }));
  expect(screen.queryByTestId('leaderboard-report')).toBeNull();
});

it('goes back to Home in the same Language', async () => {
  await open(board(), 'kreole');
  fireEvent.press(screen.getByTestId('leaderboard-home'));
  await settle();
  expect(screen.getByText('Kouri-Vini')).toBeOnTheScreen();
  expect(screen.getByTestId('home-stats')).toBeOnTheScreen();
});

it.each(['cajun', 'kreole'])('Ranks on the %s Home opens the board of that Language, and has no badge', async (language) => {
  mockGetLeaderboard.mockResolvedValue(board());
  renderApp({ initialRouteName: 'Home', initialParams: { language } });
  await settle();
  const ranks = screen.getByRole('button', { name: 'Ranks, weekly leaderboard' });
  expect(ranks).toHaveTextContent(/^award\s*Ranks$/);
  fireEvent.press(ranks);
  await settle();
  expect(mockGetLeaderboard).toHaveBeenCalledWith({ language });
  expect(screen.getByTestId('leaderboard-screen')).toBeOnTheScreen();
});

it('asks again until the server begins the week, on a phone whose clock is ahead', async () => {
  jest.setSystemTime(new Date('2027-01-04T05:59:50Z'));
  await open(board());
  mockGetLeaderboard.mockClear();
  await act(() => jest.advanceTimersByTimeAsync(31 * 1000));
  expect(mockGetLeaderboard).toHaveBeenCalledTimes(1);
  mockGetLeaderboard.mockResolvedValue(board({ weekStart: '2027-01-04', endsAt: '2027-01-11T06:00:00Z', top: [] }));
  await act(() => jest.advanceTimersByTimeAsync(31 * 1000));
  expect(screen.getByTestId('leaderboard-week')).toHaveTextContent(/Jan 4–10/);
  await act(() => jest.advanceTimersByTimeAsync(60 * 60 * 1000));
  expect(mockGetLeaderboard).toHaveBeenCalledTimes(2);
});

it('says that others are left out when a tie begins the rows around the learner', async () => {
  const tied = (username) => row(11, username, 470, { tied: true });
  await open(board({ around: [tied('Remy'), row(13, 'Lou', 460), row(14, 'LoganD', 450, { isMe: true })] }));
  expect(screen.getByTestId('leaderboard-around')).toHaveTextContent(/Ranks 11–14/);
});
