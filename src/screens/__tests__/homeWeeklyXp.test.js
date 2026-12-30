// The shipped Home and storage: the XP figure is this week's.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';

import { openHome, settle } from '../../test/playApp';
import { setupAppTests } from '../../test/setupAppTest';
import * as storage from '../../utils/storage';
import { getProfile, recordStudyAndXp } from '../../utils/storage';

setupAppTests();
const WEDNESDAY = new Date('2026-12-30T18:00:00Z');
const stats = () => screen.getByTestId('home-stats');

// An install that studied before XP was logged by week.
async function upgraded() {
  jest.setSystemTime(WEDNESDAY);
  const profile = JSON.stringify({ username: 'Player', xp: 930, streak: 4, lastStudyDate: '2026-12-29T18:00:00.000Z' });
  await AsyncStorage.multiSet([
    ['lf_profile_migrated', 'true'], ['lf_profile_cajun', profile],
    ['lf_lesson_progress', JSON.stringify({ 'cajun:fixture_cajun_u01_l01': { completed: true, completedAt: '2026-12-29T18:00:00.000Z' } })]
  ]);
  return profile;
}

it('an updated app starts the week at 0, says so, and keeps all XP ever in storage', async () => {
  const profile = await upgraded();
  await openHome();
  expect(stats()).toHaveTextContent(/^⚡ 0 this week · 🔥 4 · \d+% mastered$/);
  expect(stats().props.accessibilityLabel).toMatch(/^0 XP this week, 4 day streak, \d+% mastered$/);
  expect(await AsyncStorage.getItem('lf_profile_cajun')).toBe(profile);
});

it('a Guest without network sees new XP at once, and 0 again after Monday 00:00 Central', async () => {
  await upgraded();
  await recordStudyAndXp('cajun', 25);
  await settle();
  const { view } = await openHome();
  expect(stats()).toHaveTextContent(/^⚡ 25 this week/);
  view.unmount();
  jest.setSystemTime(new Date('2027-01-04T05:59:59Z'));
  const sunday = await openHome();
  expect(stats()).toHaveTextContent(/^⚡ 25 this week/);
  sunday.view.unmount();
  jest.setSystemTime(new Date('2027-01-04T06:00:00Z'));
  await openHome();
  expect(stats()).toHaveTextContent(/^⚡ 0 this week/);
  expect((await getProfile('cajun')).xp).toBe(955);
});

it('Home opens when the XP log cannot be read', async () => {
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  await upgraded();
  const read = AsyncStorage.getItem.getMockImplementation();
  jest.spyOn(AsyncStorage, 'getItem').mockImplementation((key) => (key === 'lf_xp_queue_v1' ? Promise.reject(new Error('disk')) : read(key)));
  await openHome();
  expect(stats()).toHaveTextContent(/^⚡ 0 this week/);
  AsyncStorage.getItem.mockImplementation(read);
});

// Jest runs in Central Time, so here the phone's day stays the same while the week changes in Chicago.
it.each(['while Home stays open', 'when the app comes back'])('outside Central Time, the week ends %s', async (how) => {
  jest.spyOn(storage, 'getTodayKey').mockReturnValue('2027-01-04');
  const listeners = new Set();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  });
  await upgraded();
  await recordStudyAndXp('cajun', 25);
  await settle();
  jest.setSystemTime(new Date('2027-01-04T05:30:00Z'));
  await openHome();
  expect(stats()).toHaveTextContent(/^⚡ 25 this week/);
  if (how === 'when the app comes back') {
    jest.setSystemTime(new Date('2027-01-04T14:00:00Z'));
    await act(async () => { for (const listener of [...listeners]) listener('active'); });
  } else await act(() => jest.advanceTimersByTimeAsync(31 * 60 * 1000));
  await settle();
  expect(stats()).toHaveTextContent(/^⚡ 0 this week/);
});

it('has no way to a leaderboard while accounts are off', async () => {
  await openHome();
  expect(screen.getByTestId('home-hub-control')).toBeOnTheScreen();
  expect(screen.queryByTestId('home-leaderboard-control')).toBeNull();
});
