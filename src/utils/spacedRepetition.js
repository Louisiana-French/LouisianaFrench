import { getNow } from './clock';
import { getReviewState, saveReviewState } from './storage';

// 100 years. A long streak multiplies the interval until the date passes the last one
// JavaScript can hold, and then saving the Card throws.
const MAX_INTERVAL_DAYS = 36500;
const DAY_MS = 86400000;

function defaultCardState() {
  return {
    repetitions: 0,
    interval: 1,
    easeFactor: 2.5,
    nextReviewAt: new Date(0).toISOString(),
    lapses: 0
  };
}

function withUsableNumbers(saved) {
  const defaults = defaultCardState();
  const card = { ...defaults, ...saved };
  const atLeast = { repetitions: 0, interval: 1, easeFactor: 1.3, lapses: 0 };
  for (const [field, minimum] of Object.entries(atLeast)) {
    if (!Number.isFinite(card[field]) || card[field] < minimum) card[field] = defaults[field];
  }
  return card;
}

// 0 for a date that can't be read, so the Card comes back instead of never being due.
function reviewTime(card) {
  return new Date(card.nextReviewAt).getTime() || 0;
}

// A date further away than the interval was saved while the device clock was ahead. Such a Card
// counts as due, or it would stay away for as long as the clock was wrong. The extra day covers
// daylight saving and small clock errors.
function isDue(card, now) {
  const { interval } = withUsableNumbers(card);
  const daysAway = (reviewTime(card) - now.getTime()) / DAY_MS;
  return daysAway <= 0 || daysAway > interval + 1;
}

export async function updateCardReview(cardId, quality) {
  const state = await getReviewState();
  const card = withUsableNumbers(state[cardId]);

  // Repeating a Lesson answers Cards again before their date. That does not show that the learner
  // remembers them for longer, so the schedule stays.
  if (quality >= 3 && !isDue(card, getNow())) {
    if (quality >= 4) card.lapses = 0;
    state[cardId] = card;
    await saveReviewState(state);
    return card;
  }

  if (quality < 3) {
    card.repetitions = 0;
    card.interval = 1;
    card.lapses += 1;
  } else {
    card.repetitions += 1;
    if (card.repetitions === 1) card.interval = 1;
    else if (card.repetitions === 2) card.interval = 3;
    else card.interval = Math.min(MAX_INTERVAL_DAYS, Math.round(card.interval * card.easeFactor));
    if (quality >= 4) card.lapses = 0;
  }

  card.easeFactor = Math.max(
    1.3,
    card.easeFactor + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02))
  );

  const next = getNow();
  next.setDate(next.getDate() + card.interval);
  card.nextReviewAt = next.toISOString();

  state[cardId] = card;
  await saveReviewState(state);
  return card;
}

export async function getDueReviewItems(items) {
  const reviewState = await getReviewState();
  const now = getNow();

  return items
    .filter((item) => reviewState[item.cardId] && isDue(reviewState[item.cardId], now))
    .sort((a, b) => reviewTime(reviewState[a.cardId]) - reviewTime(reviewState[b.cardId]));
}

export async function getWeakItems(items) {
  const reviewState = await getReviewState();

  return items
    .map((item) => ({
      ...item,
      reviewMeta: reviewState[item.cardId]
    }))
    .filter((item) => item.reviewMeta && item.reviewMeta.lapses > 0)
    .sort((a, b) => (b.reviewMeta.lapses || 0) - (a.reviewMeta.lapses || 0));
}