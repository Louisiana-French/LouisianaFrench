import { countStory } from '../reporting/reporting';
import { updateCardReview } from './spacedRepetition';
import {
  removePendingMistake,
  updateWordProgress,
  upsertPendingMistake
} from './storage';

// Runs one save of an answer, unless an earlier try already stored it. `saved` belongs to that
// answer: the caller keeps it and passes it again when the learner retries.
export async function saveOnce(saved, name, save) {
  if (saved[name]) return;
  await save();
  saved[name] = true;
}

function lessonCardQuality(activity, wasCorrect) {
  if (!wasCorrect) return 2;
  return activity.isReview ? 5 : 4;
}

function lessonXpDelta(activity, wasCorrect) {
  if (!wasCorrect) return 0;
  return activity.isReview ? 6 : 10;
}

function lessonCountsTowardScore(lessonType, activity, wasCorrect) {
  return (
    wasCorrect &&
    lessonType !== 'review' &&
    activity.type !== 'intro_card'
  );
}

function lessonNextStep(isLastActivity, mistakeCount) {
  if (!isLastActivity) return 'advance';
  if (mistakeCount > 0) return 'mistakeReview';
  return 'complete';
}

function dailyReviewCardQuality(wasCorrect) {
  return wasCorrect ? 5 : 2;
}

function dailyReviewXpDelta(wasCorrect) {
  return wasCorrect ? 8 : 0;
}

function dailyReviewNextStep(isLastActivity) {
  return isLastActivity ? 'complete' : 'advance';
}

async function recordLessonOutcome({
  language,
  activity,
  wasCorrect,
  userAnswer,
  lessonId,
  lessonType,
  isLastActivity,
  mistakeCount,
  saved
}) {
  const cardQuality = lessonCardQuality(activity, wasCorrect);
  await saveOnce(saved, 'card', () => updateCardReview(activity.cardId, cardQuality));

  if (activity.rowId) {
    await saveOnce(saved, 'word', () => updateWordProgress(language, activity.rowId, wasCorrect));
  }

  if (!wasCorrect) {
    await upsertPendingMistake(language, activity.cardId, {
      answer: userAnswer,
      source: 'lesson',
      sourceId: lessonId
    });
  }

  return {
    xpDelta: lessonXpDelta(activity, wasCorrect),
    countsTowardScore: lessonCountsTowardScore(
      lessonType,
      activity,
      wasCorrect
    ),
    nextStep: lessonNextStep(isLastActivity, mistakeCount)
  };
}

async function recordDailyReviewOutcome({
  language,
  activity,
  wasCorrect,
  userAnswer,
  isLastActivity,
  saved
}) {
  const cardQuality = dailyReviewCardQuality(wasCorrect);
  await saveOnce(saved, 'card', () => updateCardReview(activity.cardId, cardQuality));

  if (activity.rowId) {
    await saveOnce(saved, 'word', () => updateWordProgress(language, activity.rowId, wasCorrect));
  }

  if (wasCorrect) {
    await removePendingMistake(language, activity.cardId);
  } else {
    await upsertPendingMistake(language, activity.cardId, {
      answer: userAnswer,
      source: 'dailyReview',
      sourceId: null
    });
  }

  return {
    xpDelta: dailyReviewXpDelta(wasCorrect),
    countsTowardScore: false,
    nextStep: dailyReviewNextStep(isLastActivity)
  };
}

async function saveActivityOutcome({
  sessionKind,
  language,
  activity,
  wasCorrect,
  userAnswer = null,
  lessonId = null,
  lessonType = null,
  isLastActivity,
  mistakeCount = 0,
  saved = {}
}) {
  if (sessionKind === 'lesson') {
    return recordLessonOutcome({
      language,
      activity,
      wasCorrect,
      userAnswer,
      lessonId,
      lessonType,
      isLastActivity,
      mistakeCount,
      saved
    });
  }

  if (sessionKind === 'dailyReview') {
    return recordDailyReviewOutcome({
      language,
      activity,
      wasCorrect,
      userAnswer,
      isLastActivity,
      saved
    });
  }

  throw new Error(
    `recordActivityOutcome: unsupported sessionKind "${sessionKind}"`
  );
}

// For app health reports, which are off unless the learner said yes: runs `step` and counts it
// as worked or failed. `saved` belongs to one answer, so one answer counts one failure and one
// success at most for a step, however often the learner retries. The error is thrown on.
export async function countedStep(saved, story, language, step) {
  const once = (outcome) => {
    const name = `${story}:${outcome}`;
    if (!saved[name]) countStory({ story, outcome, language });
    saved[name] = true;
  };
  try {
    const result = await step();
    once('worked');
    return result;
  } catch (error) {
    once('failed');
    throw error;
  }
}

/**
 * Plans and records the Learner Progress result of one settled Activity.
 * Callers animate or navigate from nextStep; they do not pass Card quality
 * numbers or XP tables. The save is counted as the step `answer_saved`.
 */
export async function recordActivityOutcome(outcome) {
  const saved = outcome.saved ?? {};
  return countedStep(saved, 'answer_saved', outcome.language, () => saveActivityOutcome({ ...outcome, saved }));
}
