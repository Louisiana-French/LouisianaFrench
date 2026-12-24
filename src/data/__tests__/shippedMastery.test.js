import AsyncStorage from '@react-native-async-storage/async-storage';

import { recordActivityOutcome } from '../../utils/activityOutcome';
import { getHomeProjection } from '../../utils/homeProjection';
import { getDailyReviewQueue } from '../../utils/reviewQueue';
import { markLessonComplete } from '../../utils/storage';
import { getUnits } from '../lessonLoader';

const FIRST_DAY = new Date(2026, 0, 10, 9);
const DAYS_ALLOWED = 45;

const isQuestion = (activity) => activity.type !== 'intro_card';

// Release 1.0.4 stopped each Lesson at step 15, so it never asked these Words.
function wordsNeverAskedIn104(language) {
  const questionsByWord = new Map();
  for (const { lessons } of getUnits(language)) {
    for (const lesson of lessons) {
      for (const activity of lesson.activities.filter(isQuestion)) {
        const steps = questionsByWord.get(activity.rowId) || [];
        questionsByWord.set(activity.rowId, [...steps, activity.activityIndex]);
      }
    }
  }
  return [...questionsByWord].filter(([, steps]) => steps.every((step) => step > 15)).map(([rowId]) => rowId);
}

const answer = (language, sessionKind, activity) =>
  recordActivityOutcome({ sessionKind, language, activity, wasCorrect: true, isLastActivity: false });

async function finishEveryLesson(language, wasShipped = () => true) {
  for (const { lessons } of getUnits(language)) {
    for (const lesson of lessons) {
      for (const activity of lesson.activities.filter(wasShipped)) {
        await answer(language, 'lesson', activity);
      }
      await markLessonComplete(language, lesson.id);
    }
  }
}

// One Daily Review a day, every answer right, no Lesson replayed.
async function reviewUntilMastered(language) {
  const day = new Date(FIRST_DAY);
  for (let days = 0; days <= DAYS_ALLOWED; days += 1) {
    const { dashboard } = await getHomeProjection(language);
    if (dashboard.masteredWords === dashboard.totalWords) return dashboard.masteryPercent;

    day.setDate(day.getDate() + 1);
    jest.setSystemTime(day);
    for (const activity of await getDailyReviewQueue(language)) {
      await answer(language, 'dailyReview', activity);
    }
  }
  const { units } = await getHomeProjection(language);
  const stuck = units.filter((unit) => unit.masteredWords < unit.totalWords);
  throw new Error(`Not mastered after ${DAYS_ALLOWED} days: ${stuck.map(
    (unit) => `${unit.unitCode} ${unit.masteredWords}/${unit.totalWords}`
  ).join(', ')}`);
}

describe.each(['cajun', 'kreole'])('mastering every shipped %s Word', (language) => {
  beforeEach(async () => {
    jest.useFakeTimers({ now: FIRST_DAY });
    await AsyncStorage.clear();
  });

  afterEach(() => jest.useRealTimers());

  it('reaches 100% with Lessons and Daily Review alone', async () => {
    await finishEveryLesson(language);

    expect(await reviewUntilMastered(language)).toBe(100);
  });

  it('reaches 100% for a learner who finished every Lesson in 1.0.4', async () => {
    const added = wordsNeverAskedIn104(language);
    expect(added).toHaveLength({ cajun: 5, kreole: 2 }[language]);

    await finishEveryLesson(language, (activity) => !isQuestion(activity) || !added.includes(activity.rowId));

    expect(await reviewUntilMastered(language)).toBe(100);
  });
});
