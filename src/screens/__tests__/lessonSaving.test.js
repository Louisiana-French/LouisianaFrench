import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, within } from '@testing-library/react-native';

import { getAllActivities } from '../../data/lessonLoader';
import {
  answer,
  failWrites,
  hardwareBack,
  openHome,
  openLesson,
  play,
  routeNames,
  saved,
  settle,
  slowWrite,
  textOf
} from '../../test/playApp';
import { setupAppTests } from '../../test/setupAppTest';
import { updateCardReview } from '../../utils/spacedRepetition';
import { getReviewState, getWordProgress } from '../../utils/storage';

jest.mock('react-native/Libraries/Utilities/BackHandler', () =>
  jest.requireActual('react-native/Libraries/Utilities/BackHandler.android'));

setupAppTests();
jest.setTimeout(30000);

const ID = 'cajun_u01_l01';
const MISSED = 1;

let warned;
let writes;
beforeEach(() => {
  warned = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  writes?.restore();
  writes = null;
  warned.mockRestore();
});

async function start() {
  const app = await openHome();
  return { ...app, lesson: await openLesson(app.navigationRef, 'cajun', ID) };
}

// One Card is due, so Daily Review holds one question.
async function openDailyReview() {
  const card = getAllActivities('cajun').find((one) => one.type === 'multiple_choice');
  jest.setSystemTime(new Date('2026-12-20T15:00:00Z'));
  await updateCardReview(card.cardId, 4);
  jest.setSystemTime(new Date('2026-12-26T15:00:00Z'));
  const { navigationRef } = await openHome();
  await act(async () => navigationRef.navigate('DailyReview', { language: 'cajun' }));
  await settle();
  return { navigationRef, card };
}

async function pressAgain(label) {
  fireEvent.press(within(screen.getAllByTestId('activity-scroll').at(-1)).getByText(label));
  await settle();
}

describe('a Lesson with a missed Activity', () => {
  it('keeps its XP and its done mark when Back leaves Mistake Review', async () => {
    const { navigationRef, lesson } = await start();
    await play(lesson, { skip: MISSED });
    expect(routeNames(navigationRef)).toEqual(['Home', 'MistakeReview']);

    expect(await hardwareBack()).toBe('stayed in the app');

    expect(routeNames(navigationRef)).toEqual(['Home']);
    expect(await saved('cajun', ID)).toEqual({ xp: 140, lessonDone: true, cardsScheduled: 15, pendingMistakes: 1 });
  });

  it('keeps them when the app is closed during Mistake Review', async () => {
    const { lesson, view } = await start();
    await play(lesson, { skip: MISSED });
    view.unmount();
    await openHome();
    expect(await saved('cajun', ID)).toMatchObject({ xp: 140, lessonDone: true, pendingMistakes: 1 });
  });

  it('gets the 10 XP of Mistake Review when the mistake is fixed later from Home', async () => {
    const { lesson } = await start();
    await play(lesson, { skip: MISSED });
    await hardwareBack();
    fireEvent.press(screen.getByTestId('home-mistakes-control'));
    await settle();
    await answer(lesson.activities[MISSED]);
    expect(await saved('cajun', ID)).toEqual({ xp: 150, lessonDone: true, cardsScheduled: 15, pendingMistakes: 0 });
  });

  it('shows the whole Session and one new streak day after Mistake Review', async () => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    await AsyncStorage.setItem('lf_profile_cajun', JSON.stringify({
      username: 'Player', xp: 20, streak: 3, lastStudyDate: yesterday.toISOString()
    }));
    const { lesson } = await start();
    await play(lesson, { skip: MISSED });
    await answer(lesson.activities[MISSED]);

    expect(screen.getByTestId('lesson-complete-xp')).toHaveTextContent('⚡ 150');
    expect(screen.getByTestId('lesson-complete-streak')).toHaveTextContent('🔥 Streak: 4');
    expect(screen.getByText('📝 1')).toBeOnTheScreen();
    expect(await saved('cajun', ID)).toMatchObject({ xp: 170, lessonDone: true, pendingMistakes: 0 });
  });
});

describe('the Home control in Mistake Review', () => {
  it('leaves a finished Lesson with its XP, and keeps the open mistake for later', async () => {
    const { navigationRef, lesson } = await start();
    await play(lesson, { skip: MISSED });
    fireEvent.press(screen.getByRole('button', { name: 'Back to Home' }));
    await settle();
    expect(routeNames(navigationRef)).toEqual(['Home']);
    expect(screen.getByTestId('mistakes-count')).toHaveTextContent('1');
    expect(await saved('cajun', ID)).toMatchObject({ xp: 140, lessonDone: true, pendingMistakes: 1 });
  });

  it('leaves a review opened from Home, and gives no XP for it', async () => {
    const { navigationRef, lesson } = await start();
    await play(lesson, { skip: MISSED });
    await hardwareBack();
    fireEvent.press(screen.getByTestId('home-mistakes-control'));
    await settle();
    fireEvent.press(screen.getByTestId('mistake-review-home-button'));
    await settle();
    expect(routeNames(navigationRef)).toEqual(['Home']);
    expect(await saved('cajun', ID)).toMatchObject({ xp: 140, pendingMistakes: 1 });
  });
});

describe('a retry after a failed save', () => {
  it.each(['lf_profile_cajun', 'lf_lesson_progress'])('gives the Lesson XP once when %s fails', async (key) => {
    const { navigationRef, lesson } = await start();
    await play(lesson, { stopBefore: 1 });
    writes = failWrites(key);
    await answer(lesson.activities.at(-1));
    expect(writes.failed()).toBe(1);
    expect(routeNames(navigationRef)).toEqual(['Home', 'Lesson']);

    await pressAgain('Next Question');

    expect(routeNames(navigationRef)).toEqual(['Home', 'LessonComplete']);
    expect(screen.getByTestId('lesson-complete-xp')).toHaveTextContent('⚡ 150');
    expect(await saved('cajun', ID)).toMatchObject({ xp: 150, lessonDone: true });
  });

  it('gives the Lesson XP once when the done mark fails before Mistake Review', async () => {
    const { navigationRef, lesson } = await start();
    await play(lesson, { skip: MISSED, stopBefore: 1 });
    writes = failWrites('lf_lesson_progress');
    await answer(lesson.activities.at(-1));
    await pressAgain('Next Question');
    expect(routeNames(navigationRef)).toEqual(['Home', 'MistakeReview']);
    expect(await saved('cajun', ID)).toMatchObject({ xp: 140, lessonDone: true });
  });

  it('is not needed when only the leaderboard log fails', async () => {
    const { navigationRef, lesson } = await start();
    await play(lesson, { stopBefore: 1 });
    writes = failWrites('lf_xp_queue_v1');
    await answer(lesson.activities.at(-1));
    expect(writes.failed()).toBe(1);
    expect(routeNames(navigationRef)).toEqual(['Home', 'LessonComplete']);
    expect(await saved('cajun', ID)).toMatchObject({ xp: 150, lessonDone: true });
  });

  it('counts a wrong answer in a Lesson once', async () => {
    const { lesson } = await start();
    await answer(lesson.activities[0]);
    const question = lesson.activities[MISSED];
    writes = failWrites('lf_pending_mistakes');
    await answer(question, { skip: true });
    expect(writes.failed()).toBe(1);

    await pressAgain('Continue');

    const word = (await getWordProgress())[`cajun:${question.rowId}`];
    // The "New word" Card before it counted one right answer for the same Word.
    expect(word).toMatchObject({ seen: 2, wrong: 1 });
    expect((await getReviewState())[question.cardId].lapses).toBe(1);
    expect((await saved('cajun', ID)).pendingMistakes).toBe(1);
  });

  it.each(['lf_word_progress', 'lf_profile_cajun'])('counts a fixed mistake once when %s fails', async (key) => {
    const { navigationRef, lesson } = await start();
    await play(lesson, { skip: MISSED });
    const question = lesson.activities[MISSED];
    const before = (await getWordProgress())[`cajun:${question.rowId}`];
    writes = failWrites(key);
    await answer(question);
    expect(writes.failed()).toBe(1);

    await pressAgain('Next Question');

    expect(routeNames(navigationRef)).toEqual(['Home', 'LessonComplete']);
    expect(screen.getByTestId('lesson-complete-xp')).toHaveTextContent('⚡ 150');
    expect(await saved('cajun', ID)).toMatchObject({ xp: 150, pendingMistakes: 0 });
    expect((await getReviewState())[question.cardId].repetitions).toBeLessThan(2);
    expect((await getWordProgress())[`cajun:${question.rowId}`].seen).toBe(before.seen + 1);
  });

  it.each([
    'lf_word_progress', 'lf_daily_review_log_v2_cajun', 'lf_profile_cajun'
  ])('counts a Daily Review answer once when %s fails', async (key) => {
    const { card } = await openDailyReview();
    writes = failWrites(key);
    await answer(card);
    expect(writes.failed()).toBe(1);

    await pressAgain('Next Question');

    expect(screen.getByTestId('lesson-complete-xp')).toHaveTextContent('⚡ 8');
    expect((await saved('cajun', ID)).xp).toBe(8);
    expect((await getReviewState())[card.cardId].repetitions).toBe(2);
    expect((await getWordProgress())[`cajun:${card.rowId}`].seen).toBe(1);
  });
});

describe('Back while the last answer is still being saved', () => {
  async function leaveDuringSave(navigationRef, activity, from) {
    writes = slowWrite('lf_profile_cajun');
    await answer(activity);
    expect(writes.waiting()).toBe(true);
    expect(routeNames(navigationRef)).toEqual(['Home', from]);
    expect(await hardwareBack()).toBe('stayed in the app');
    expect(routeNames(navigationRef)).toEqual(['Home']);
    await writes.finish();
  }

  it('stays on Home after a Lesson, and still saves it', async () => {
    const { navigationRef, lesson } = await start();
    await play(lesson, { stopBefore: 1 });
    await leaveDuringSave(navigationRef, lesson.activities.at(-1), 'Lesson');
    expect(routeNames(navigationRef)).toEqual(['Home']);
    expect(await saved('cajun', ID)).toMatchObject({ xp: 150, lessonDone: true });
    expect(textOf('home-current-unit')).toContain('Part 2');
  });

  it('stays on Home after a Lesson with a mistake, and keeps the mistake', async () => {
    const { navigationRef, lesson } = await start();
    await play(lesson, { skip: MISSED, stopBefore: 1 });
    await leaveDuringSave(navigationRef, lesson.activities.at(-1), 'Lesson');
    expect(routeNames(navigationRef)).toEqual(['Home']);
    expect(await saved('cajun', ID)).toMatchObject({ xp: 140, lessonDone: true, pendingMistakes: 1 });
    expect(textOf('home-current-unit')).toContain('Part 2');
  });

  it('stays on Home after Mistake Review, and still gives its XP', async () => {
    const { navigationRef, lesson } = await start();
    await play(lesson, { skip: MISSED });
    await leaveDuringSave(navigationRef, lesson.activities[MISSED], 'MistakeReview');
    expect(routeNames(navigationRef)).toEqual(['Home']);
    expect(await saved('cajun', ID)).toMatchObject({ xp: 150, pendingMistakes: 0 });
  });

  it('stays in the Dictionary when a Mistake Review from Home ends late', async () => {
    const { navigationRef, lesson } = await start();
    await play(lesson, { skip: MISSED });
    await hardwareBack();
    fireEvent.press(screen.getByTestId('home-mistakes-control'));
    await settle();
    writes = slowWrite('lf_profile_cajun');
    await answer(lesson.activities[MISSED]);
    await hardwareBack();
    fireEvent.press(screen.getByTestId('home-dictionary-control'));
    await settle();
    await writes.finish();
    expect(routeNames(navigationRef)).toEqual(['Home', 'Dictionary']);
  });

  it('stays on Home after Daily Review, and still gives its XP', async () => {
    const { navigationRef, card } = await openDailyReview();
    await leaveDuringSave(navigationRef, card, 'DailyReview');
    expect(routeNames(navigationRef)).toEqual(['Home']);
    expect((await saved('cajun', ID)).xp).toBe(8);
  });
});
