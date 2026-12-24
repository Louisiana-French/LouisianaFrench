import { getAllActivities } from '../data/lessonLoader';
import { getDueReviewItems, getWeakItems } from './spacedRepetition';
import { getLessonProgress, getReviewState, getWordProgress } from './storage';

export async function getDailyReviewQueue(language) {
  const activities = getAllActivities(language).filter((activity) => activity.type !== 'intro_card');
  const [reviewState, wordProgress, lessonProgress] = await Promise.all([
    getReviewState(),
    getWordProgress(),
    getLessonProgress()
  ]);
  // A match quiz has no rowId and credits no Word, so it never counts as unmastered.
  const isUnmastered = (activity) =>
    Boolean(activity.rowId) &&
    wordProgress[`${language}:${activity.rowId}`]?.status !== 'mastered';
  // Finishing a Lesson saves review state for its Cards. A Word in a finished Lesson has none
  // when a Catalog update added its question or changed its Card ids afterwards, and then
  // nothing else brings it back.
  const askedWords = new Set(
    activities.filter((activity) => reviewState[activity.cardId]).map((activity) => activity.rowId)
  );
  const oneCardPerNeverAskedWord = activities.filter((activity) => {
    if (!isUnmastered(activity) || askedWords.has(activity.rowId)) return false;
    if (!lessonProgress[`${language}:${activity.lessonId}`]?.completed) return false;
    askedWords.add(activity.rowId);
    return true;
  });

  const due = await getDueReviewItems(activities);
  const weak = await getWeakItems(due);
  const seen = new Set();

  return [
    ...weak,
    ...due.filter(isUnmastered),
    ...oneCardPerNeverAskedWord,
    ...due
  ]
    .filter((activity) => {
      if (seen.has(activity.cardId)) return false;
      seen.add(activity.cardId);
      return true;
    })
    .slice(0, 15)
    .map((activity) => ({ ...activity, isReview: true }));
}
