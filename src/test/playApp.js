// Shared steps for whole-app tests: the shipped Catalog, the real navigator, one Activity at a time.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createNavigationContainerRef } from '@react-navigation/native';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { BackHandler, DeviceEventEmitter } from 'react-native';

import { getLessonById, getUnitPreface } from '../data/lessonLoader';
import { renderApp } from './renderApp';
import {
  getLessonProgress,
  getPendingMistakes,
  getProfile,
  getReviewState,
  markPrefaceRead
} from '../utils/storage';

export const settle = (ms = 400) => act(() => jest.advanceTimersByTimeAsync(ms));

export async function openHome({ language = 'cajun' } = {}) {
  const navigationRef = createNavigationContainerRef();
  const view = renderApp({ initialRouteName: 'Home', initialParams: { language }, navigationRef });
  await settle();
  expect(screen.getByTestId('home-stats')).toBeOnTheScreen();
  return { navigationRef, view };
}

export const routeNames = (navigationRef) => navigationRef.getRootState().routes.map((route) => route.name);

export async function openLesson(navigationRef, language, lessonId) {
  const lesson = getLessonById(language, lessonId);
  const preface = getUnitPreface(language, lesson.unit);
  if (preface) await markPrefaceRead(preface.id);
  await act(async () => navigationRef.navigate('Lesson', { language, lessonId }));
  await settle();
  return lesson;
}

const shown = () => within(screen.getAllByTestId('activity-scroll').at(-1));
export async function tap(label, which = 0) {
  const all = shown().getAllByText(label);
  fireEvent.press(all.at(which));
  await settle(50);
}

export async function answer(activity, { skip = false } = {}) {
  if (activity.type === 'intro_card') {
    await tap('Continue');
    return settle();
  }
  if (skip) {
    await tap('Skip');
    await tap('Continue');
    return settle();
  }
  if (activity.type === 'match_pairs') {
    for (const { left, right } of activity.pairs) {
      await tap(left);
      await tap(right, -1);
    }
  } else {
    if (activity.type === 'typing') {
      fireEvent.changeText(shown().getByPlaceholderText('Type your answer'), activity.answer);
    } else if (activity.type === 'sentence_build') {
      for (const token of activity.answerTokens) await tap(token, -1);
    } else if (activity.type === 'select_multiple') {
      for (const one of activity.answers) await tap(one);
    } else {
      await tap(activity.answer);
    }
    await tap('Check');
  }
  expect(shown().getByText('Correct!')).toBeOnTheScreen();
  await tap('Next Question');
  return settle();
}

export async function play(lesson, { skip = -1, stopBefore = 0 } = {}) {
  const activities = lesson.activities.slice(0, lesson.activities.length - stopBefore);
  for (const [index, activity] of activities.entries()) {
    await answer(activity, { skip: index === skip });
  }
}

export async function saved(language, lessonId) {
  return {
    xp: (await getProfile(language)).xp,
    lessonDone: Boolean((await getLessonProgress())[`${language}:${lessonId}`]?.completed),
    cardsScheduled: Object.keys(await getReviewState()).length,
    pendingMistakes: (await getPendingMistakes(language)).length
  };
}

// Needs BackHandler.android in place of the iOS stub; each test file that uses it mocks the module.
export async function hardwareBack() {
  const exit = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => {});
  await act(async () => {
    DeviceEventEmitter.emit('hardwareBackPress');
  });
  const left = exit.mock.calls.length > 0;
  exit.mockRestore();
  await settle();
  return left ? 'left the app' : 'stayed in the app';
}

// The next write of `key` fails, `times` times. Everything else is stored.
export function failWrites(key, times = 1) {
  const real = AsyncStorage.setItem.getMockImplementation();
  let left = times;
  AsyncStorage.setItem.mockImplementation(async (k, value) => {
    if (k === key && left > 0) {
      left -= 1;
      throw new Error(`storage set failed: ${k}`);
    }
    return real(k, value);
  });
  return { failed: () => times - left, restore: () => AsyncStorage.setItem.mockImplementation(real) };
}

// The next write of `key` waits until `finish` is called.
export function slowWrite(key) {
  const real = AsyncStorage.setItem.getMockImplementation();
  let finish;
  const finished = new Promise((resolve) => {
    finish = resolve;
  });
  let waiting = false;
  AsyncStorage.setItem.mockImplementation(async (k, value) => {
    if (k === key && !waiting) {
      waiting = true;
      await finished;
    }
    return real(k, value);
  });
  return {
    waiting: () => waiting,
    finish: async () => {
      finish();
      await settle();
    },
    restore: () => {
      finish();
      AsyncStorage.setItem.mockImplementation(real);
    }
  };
}

// The words in the element with this testID, or 'not shown'. A failed toBeNull() on an element
// cannot be printed under React Navigation, so tests compare text.
export function textOf(testID, { all = false } = {}) {
  const words = (node) => (typeof node === 'string' ? [node] : (node?.children ?? []).flatMap(words));
  const found = screen.queryAllByTestId(testID, { includeHiddenElements: all }).map((node) => words(node).join(' | '));
  if (all) return found;
  return found[0] ?? 'not shown';
}
