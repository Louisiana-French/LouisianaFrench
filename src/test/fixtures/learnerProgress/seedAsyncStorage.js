import AsyncStorage from '@react-native-async-storage/async-storage';

import { compactCatalogLessons } from '../catalog/compactCatalog';
import { buildCardReviewState } from './cardBuilder';

const storageKeys = Object.freeze({
  profile: 'lf_profile',
  profileCajun: 'lf_profile_cajun',
  profileKreole: 'lf_profile_kreole',
  profileMigrated: 'lf_profile_migrated',
  lessonProgress: 'lf_lesson_progress',
  wordProgress: 'lf_word_progress',
  reviewState: 'lf_review_state',
  dailyReviewLog: 'lf_daily_review_log',
  dailyReviewLogV2Cajun: 'lf_daily_review_log_v2_cajun',
  dailyReviewLogV2Kreole: 'lf_daily_review_log_v2_kreole',
  dailyReviewMigrated: 'lf_daily_review_migrated',
  leaderboard: 'lf_leaderboard',
  lastWorkedUnit: 'lf_last_worked_unit',
  pendingMistakes: 'lf_pending_mistakes',
  practiceLog: 'lf_practice_log'
});

function storageEntries(records) {
  return Object.entries(records).map(([name, value]) => {
    const key = storageKeys[name];
    if (!key) throw new Error(`Unknown AsyncStorage fixture: ${name}`);
    return [key, value];
  });
}

const REVIEWED_LONG_FROM_NOW = buildCardReviewState({
  interval: 36500, nextReviewAt: '2099-01-01T12:00:00.000Z'
});

// Finishing a Lesson in the app saves review state for each of its Cards, so a seeded
// finished Lesson has it too. Cards a test does not name are due long after any test clock.
function withFinishedLessonCards(records) {
  if (!records.lessonProgress) return records;

  const finishedCards = Object.entries(compactCatalogLessons).flatMap(([language, lessons]) =>
    lessons
      .filter((lesson) => records.lessonProgress[`${language}:${lesson.id}`]?.completed)
      .flatMap((lesson) => lesson.activities.map(({ cardId }) => [cardId, REVIEWED_LONG_FROM_NOW]))
  );

  if (!finishedCards.length) return records;
  return {
    ...records,
    reviewState: { ...Object.fromEntries(finishedCards), ...records.reviewState }
  };
}

export async function seedAsyncStorage(records) {
  await Promise.all(
    storageEntries(withFinishedLessonCards(records)).map(([key, value]) =>
      AsyncStorage.setItem(key, JSON.stringify(value))
    )
  );
}

export async function seedRawAsyncStorage(records) {
  await Promise.all(
    storageEntries(records).map(([key, value]) => AsyncStorage.setItem(key, value))
  );
}
