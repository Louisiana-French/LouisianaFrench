import AsyncStorage from '@react-native-async-storage/async-storage';

import { getAllActivities } from '../../data/lessonLoader';
import { failWrites } from '../../test/playApp';
import snapshot from '../../test/fixtures/savedProgress/release-1.0.4.json';
import { recordActivityOutcome } from '../activityOutcome';
import { getWordProgress, markLessonComplete, recordStudyAndXp } from '../storage';

const activity = getAllActivities('cajun').find((one) => one.type === 'multiple_choice');
const answer = (wasCorrect = true) => recordActivityOutcome({
  sessionKind: 'lesson', language: 'cajun', activity, wasCorrect, lessonId: activity.lessonId, isLastActivity: false
});

const SAVES = [
  ['lf_word_progress', answer],
  ['lf_review_state', answer],
  ['lf_pending_mistakes', () => answer(false)],
  ['lf_lesson_progress', () => markLessonComplete('cajun', 'cajun_u01_l02')],
  ['lf_profile_cajun', () => recordStudyAndXp('cajun', 10)],
  ['lf_profile_kreole', () => recordStudyAndXp('kreole', 10)]
];
const cutText = (key) => snapshot.storage[key].slice(0, -20);
const read = (key) => AsyncStorage.getItem(key);

let warned;
let writes;
beforeEach(async () => {
  await AsyncStorage.clear();
  warned = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  writes?.restore();
  writes = null;
  warned.mockRestore();
});

describe('saved progress that cannot be read', () => {
  it.each(SAVES)('%s: is copied before the next save, and the save goes on', async (key, save) => {
    await AsyncStorage.setItem(key, cutText(key));

    await save();

    expect(await read(`${key}_unreadable`)).toBe(cutText(key));
    expect(Object.keys(JSON.parse(await read(key))).length).toBeGreaterThan(0);
  });

  it.each(['[1,2]', '"text"', '7'])('is copied when it holds the wrong type: %s', async (raw) => {
    await AsyncStorage.setItem('lf_word_progress', raw);
    await answer();
    expect(await read('lf_word_progress_unreadable')).toBe(raw);
  });

  it('keeps the first copy when the store breaks again', async () => {
    await AsyncStorage.setItem('lf_word_progress', cutText('lf_word_progress'));
    await answer();
    await AsyncStorage.setItem('lf_word_progress', '{"later":');
    await answer();
    expect(await read('lf_word_progress_unreadable')).toBe(cutText('lf_word_progress'));
    expect(JSON.parse(await read('lf_word_progress'))[`cajun:${activity.rowId}`].seen).toBe(1);
  });

  it('does not stop the save when the copy fails, and copies at the next save', async () => {
    await AsyncStorage.setItem('lf_word_progress', cutText('lf_word_progress'));
    writes = failWrites('lf_word_progress_unreadable');

    await answer();

    expect(writes.failed()).toBe(1);
    expect(await read('lf_word_progress_unreadable')).toBeNull();
    expect((await getWordProgress())[`cajun:${activity.rowId}`].seen).toBe(1);

    await answer();
    expect(await read('lf_word_progress_unreadable')).toBe(cutText('lf_word_progress'));
    expect((await getWordProgress())[`cajun:${activity.rowId}`].seen).toBe(2);
  });

  it('is left alone while it is only read', async () => {
    await AsyncStorage.setItem('lf_word_progress', cutText('lf_word_progress'));
    expect(await getWordProgress()).toEqual({});
    expect(await AsyncStorage.getAllKeys()).toEqual(['lf_word_progress']);
    expect(await read('lf_word_progress')).toBe(cutText('lf_word_progress'));
    await answer();
  });
});

it('makes no copy of progress saved by 1.0.4 that can be read', async () => {
  await AsyncStorage.multiSet(Object.entries(snapshot.storage));
  const before = JSON.parse(snapshot.storage.lf_word_progress);

  for (const [, save] of SAVES) await save();

  expect((await AsyncStorage.getAllKeys()).filter((key) => key.endsWith('_unreadable'))).toEqual([]);
  expect(await getWordProgress()).toMatchObject(Object.fromEntries(
    Object.entries(before).filter(([key]) => key !== `cajun:${activity.rowId}`)
  ));
});
