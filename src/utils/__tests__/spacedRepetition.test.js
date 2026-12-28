import AsyncStorage from '@react-native-async-storage/async-storage';
import { clock } from '../../test/fixtures/clock';
import { buildCardReviewState } from '../../test/fixtures/learnerProgress/cardBuilder';
import { updateCardReview, getDueReviewItems, getWeakItems } from '../spacedRepetition';
import { getReviewState, saveReviewState } from '../storage';

const HUNDRED_YEARS_IN_DAYS = 36500;

// Characterizes the current spaced-repetition Card scheduling interface
// (`src/utils/spacedRepetition.js`) backed by the real AsyncStorage jest
// mock and fake system time.
//
// Screens are explicitly out of scope. The resolved Daily Review defect and
// Issue #30 are not exercised here; this module cannot see which screen calls it.

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

function daysAfter(base, days) {
  const date = new Date(base);
  date.setDate(date.getDate() + days);
  return date;
}

// Answers the Card on the date it is due, or now for a Card that has no date yet.
async function answerWhenDue(cardId, quality) {
  const saved = (await getReviewState())[cardId];
  if (saved) jest.setSystemTime(new Date(saved.nextReviewAt));
  return updateCardReview(cardId, quality);
}

describe('updateCardReview', () => {
  it('schedules a brand-new Card on its first successful review', async () => {
    const now = clock.reviewStart();
    jest.setSystemTime(now);

    const card = await updateCardReview('cajun:u01_w0001:mc', 4);

    expect(card.repetitions).toBe(1);
    expect(card.interval).toBe(1);
    expect(card.lapses).toBe(0);
    expect(card.nextReviewAt).toBe(daysAfter(now, 1).toISOString());
  });

  it('grows the interval schedule 1, 3, then ease-factor-scaled on consecutive due reviews', async () => {
    jest.setSystemTime(clock.reviewStart());

    await answerWhenDue('cajun:u01_w0001:mc', 4);
    const second = await answerWhenDue('cajun:u01_w0001:mc', 4);
    expect(second.repetitions).toBe(2);
    expect(second.interval).toBe(3);

    const third = await answerWhenDue('cajun:u01_w0001:mc', 4);
    expect(third.repetitions).toBe(3);
    // easeFactor is unchanged at quality 4, so interval = round(3 * 2.5) = 8.
    expect(third.interval).toBe(8);
    expect(third.easeFactor).toBe(2.5);
  });

  it('increases the ease factor on a high-quality review', async () => {
    jest.setSystemTime(clock.reviewStart());

    const card = await updateCardReview('cajun:u01_w0001:mc', 5);
    expect(card.easeFactor).toBeCloseTo(2.6);
  });

  it('resets repetitions and interval and records a lapse on a low-quality review', async () => {
    jest.setSystemTime(clock.reviewStart());

    await updateCardReview('cajun:u01_w0001:mc', 4);
    await updateCardReview('cajun:u01_w0001:mc', 4);
    const lapsed = await updateCardReview('cajun:u01_w0001:mc', 1);

    expect(lapsed.repetitions).toBe(0);
    expect(lapsed.interval).toBe(1);
    expect(lapsed.lapses).toBe(1);
  });

  it.each([4, 5])('graduates a weak Card after a quality %i review', async (quality) => {
    jest.setSystemTime(clock.reviewStart());
    await saveReviewState({
      weakCard: buildCardReviewState({
        repetitions: 0, lapses: 1, nextReviewAt: clock.reviewStart().toISOString()
      })
    });

    const card = await updateCardReview('weakCard', quality);

    expect(card.repetitions).toBe(1);
    expect(card.lapses).toBe(0);
    expect(await getWeakItems([{ cardId: 'weakCard' }])).toEqual([]);
  });

  it('persists Card state across calls, keyed by Card id', async () => {
    jest.setSystemTime(clock.reviewStart());

    await updateCardReview('cajun:u01_w0001:mc', 4);
    await updateCardReview('cajun:u01_w0002:mc', 4);

    const first = await answerWhenDue('cajun:u01_w0001:mc', 4);
    expect(first.repetitions).toBe(2);
  });

  it.each([
    [4, [1, 3, 8, 20, 50, 125, 313, 783, 1958, 4895, 12238, 30595]],
    [5, [1, 3, 8, 22, 64, 192, 595, 1904, 6283, 21362]]
  ])('grows the interval up to 100 years on a quality %i streak', async (quality, intervals) => {
    jest.setSystemTime(clock.reviewStart());

    for (const interval of intervals) {
      const card = await answerWhenDue('streakCard', quality);
      expect(card.interval).toBe(interval);
      expect(card.nextReviewAt).toBe(daysAfter(new Date(), interval).toISOString());
    }
  });

  it.each([3, 4, 5])('never fails on a long quality %i streak', async (quality) => {
    jest.setSystemTime(clock.reviewStart());

    let card;
    for (let review = 0; review < 200; review += 1) {
      card = await answerWhenDue('streakCard', quality);
    }

    expect(card.repetitions).toBe(200);
    expect(card.interval).toBe(HUNDRED_YEARS_IN_DAYS);
    expect(card.nextReviewAt).toBe(daysAfter(new Date(), HUNDRED_YEARS_IN_DAYS).toISOString());
    expect(await getDueReviewItems([{ cardId: 'streakCard' }])).toEqual([]);
  });

  it.each([4, 5])('limits a very large saved interval after a quality %i review', async (quality) => {
    jest.setSystemTime(clock.reviewStart());
    await saveReviewState({
      streakCard: buildCardReviewState({
        repetitions: 20,
        interval: 90000000,
        nextReviewAt: '+248437-01-01T15:00:00.000Z'
      })
    });
    expect(await getDueReviewItems([{ cardId: 'streakCard' }])).toEqual([]);

    const card = await answerWhenDue('streakCard', quality);

    expect(card.interval).toBe(HUNDRED_YEARS_IN_DAYS);
    expect(card.nextReviewAt).toBe(daysAfter(new Date(), HUNDRED_YEARS_IN_DAYS).toISOString());
  });

  it('brings a Card with a very large saved interval back the next day after a miss', async () => {
    const now = clock.reviewStart();
    jest.setSystemTime(now);
    await saveReviewState({
      streakCard: buildCardReviewState({ repetitions: 20, interval: 90000000 })
    });

    const card = await updateCardReview('streakCard', 2);

    expect(card.interval).toBe(1);
    expect(card.nextReviewAt).toBe(daysAfter(now, 1).toISOString());
  });

  it.each([
    ['null', null],
    ['text', 'soon'],
    ['zero', 0],
    ['a large negative number', -900000000],
    ['missing', undefined]
  ])('starts from a short interval when the saved one is %s', async (_label, interval) => {
    const now = clock.reviewStart();
    jest.setSystemTime(now);
    await saveReviewState({
      damagedCard: {
        ...buildCardReviewState({ repetitions: 5, nextReviewAt: now.toISOString() }), interval
      }
    });

    const card = await updateCardReview('damagedCard', 4);

    expect(card.interval).toBe(3);
    expect(card.nextReviewAt).toBe(daysAfter(now, 3).toISOString());
  });

  it('replaces every unusable saved number and saves usable ones', async () => {
    const now = clock.reviewStart();
    jest.setSystemTime(now);
    await saveReviewState({
      damagedCard: { repetitions: null, interval: null, easeFactor: null, lapses: null }
    });

    await updateCardReview('damagedCard', 4);

    expect((await getReviewState()).damagedCard).toEqual({
      repetitions: 1,
      interval: 1,
      easeFactor: 2.5,
      nextReviewAt: daysAfter(now, 1).toISOString(),
      lapses: 0
    });
  });
});

describe('an answer before the review date', () => {
  const CARD = 'cajun:u01_w0001:mc';
  const DAY = 86400000;
  const dueNow = async () => (await getDueReviewItems([{ cardId: CARD }])).length === 1;

  it('keeps the interval and the date however often the Card is answered right that day', async () => {
    const now = clock.reviewStart();
    jest.setSystemTime(now);
    const first = await updateCardReview(CARD, 4);
    for (let repeat = 0; repeat < 6; repeat += 1) await updateCardReview(CARD, 4);

    expect((await getReviewState())[CARD]).toEqual(first);
    jest.setSystemTime(daysAfter(now, 1));
    expect(await dueNow()).toBe(true);
  });

  it('lengthens the interval only on due days when a Lesson is repeated every day', async () => {
    jest.setSystemTime(clock.reviewStart());
    const intervals = [];
    for (let day = 0; day < 13; day += 1) {
      intervals.push((await updateCardReview(CARD, 4)).interval);
      jest.setSystemTime(Date.now() + DAY);
    }
    expect(intervals).toEqual([1, 3, 3, 3, 8, 8, 8, 8, 8, 8, 8, 8, 20]);
  });

  it('clears the lapses of a missed Card that is fixed the same day, and asks it the next day', async () => {
    const now = clock.reviewStart();
    jest.setSystemTime(now);
    await updateCardReview(CARD, 2);
    const fixed = await updateCardReview(CARD, 4);

    expect(fixed).toMatchObject({ lapses: 0, interval: 1, nextReviewAt: daysAfter(now, 1).toISOString() });
  });

  it('starts the Card over on a wrong answer', async () => {
    jest.setSystemTime(clock.reviewStart());
    await answerWhenDue(CARD, 4);
    await answerWhenDue(CARD, 4);
    jest.setSystemTime(Date.now() + DAY);

    const missed = await updateCardReview(CARD, 2);

    expect(missed).toMatchObject({
      repetitions: 0, interval: 1, lapses: 1, nextReviewAt: daysAfter(new Date(), 1).toISOString()
    });
  });

  it('counts a Card whose saved date cannot be read as due, and gives it a new date', async () => {
    const now = clock.reviewStart();
    jest.setSystemTime(now);
    await saveReviewState({ [CARD]: buildCardReviewState({ repetitions: 0, nextReviewAt: 'soon' }) });
    expect(await dueNow()).toBe(true);

    expect((await updateCardReview(CARD, 4)).nextReviewAt).toBe(daysAfter(now, 1).toISOString());
  });
});

describe('a review date saved while the device clock was ahead', () => {
  const CARD = 'cajun:u01_w0001:mc';
  const today = clock.reviewStart();
  const dueOn = async (date) => {
    jest.setSystemTime(date);
    return (await getDueReviewItems([{ cardId: CARD }])).length === 1;
  };

  it('makes the Card due once the clock is right, and the next answer gives it a normal date', async () => {
    jest.setSystemTime(daysAfter(today, 1000));
    await updateCardReview(CARD, 4);

    expect(await dueOn(today)).toBe(true);
    const card = await updateCardReview(CARD, 4);

    expect(card).toMatchObject({ repetitions: 2, interval: 3, nextReviewAt: daysAfter(today, 3).toISOString() });
    expect(await dueOn(daysAfter(today, 2))).toBe(false);
    expect(await dueOn(daysAfter(today, 3))).toBe(true);
  });

  it('gives a missed Card its normal date the same way', async () => {
    jest.setSystemTime(daysAfter(today, 1000));
    await updateCardReview(CARD, 2);
    jest.setSystemTime(today);
    expect((await updateCardReview(CARD, 5)).nextReviewAt).toBe(daysAfter(today, 1).toISOString());
  });

  it.each([1, 3, 20, 125])('leaves a Card with a %i-day interval alone, up to one day more', async (interval) => {
    const at = (extraMs) => new Date(daysAfter(today, interval).getTime() + extraMs).toISOString();
    const DAY = 86400000;
    await saveReviewState({ [CARD]: buildCardReviewState({ interval, nextReviewAt: at(0) }) });
    expect(await dueOn(today)).toBe(false);
    await saveReviewState({ [CARD]: buildCardReviewState({ interval, nextReviewAt: at(DAY - 3600000) }) });
    expect(await dueOn(today)).toBe(false);
    await saveReviewState({ [CARD]: buildCardReviewState({ interval, nextReviewAt: at(DAY + 3600001) }) });
    expect(await dueOn(today)).toBe(true);
  });

  it('keeps every right answer early or due by the same rule as Daily Review', async () => {
    jest.setSystemTime(today);
    for (const daysAway of [-1, 0, 1, 9, 10, 400]) {
      const nextReviewAt = daysAfter(today, daysAway).toISOString();
      await saveReviewState({ [CARD]: buildCardReviewState({ interval: 8, nextReviewAt }) });
      const wasDue = (await getDueReviewItems([{ cardId: CARD }])).length === 1;
      const card = await updateCardReview(CARD, 4);
      expect({ daysAway, moved: card.nextReviewAt !== nextReviewAt }).toEqual({ daysAway, moved: wasDue });
    }
  });
});

describe('getDueReviewItems', () => {
  it('excludes items with no Card review state at all', async () => {
    const items = [{ cardId: 'cajun:u01_w0001:mc' }];
    expect(await getDueReviewItems(items)).toEqual([]);
  });

  it('includes only the Card whose nextReviewAt has already passed', async () => {
    jest.setSystemTime(clock.dueNow());
    await saveReviewState({
      dueCard: buildCardReviewState({ nextReviewAt: clock.pastDue().toISOString() }),
      notDueCard: buildCardReviewState({ nextReviewAt: clock.futureDue().toISOString() })
    });

    const items = [{ cardId: 'dueCard' }, { cardId: 'notDueCard' }];
    const due = await getDueReviewItems(items);

    expect(due.map((i) => i.cardId)).toEqual(['dueCard']);
  });

  it('excludes a Card scheduled for the future', async () => {
    jest.setSystemTime(clock.dueNow());
    await saveReviewState({ futureCard: buildCardReviewState() });

    const items = [{ cardId: 'futureCard' }];
    expect(await getDueReviewItems(items)).toEqual([]);
  });

  it('includes a Card due exactly now', async () => {
    const now = clock.dueNow();
    jest.setSystemTime(now);
    await saveReviewState({
      dueNow: buildCardReviewState({ nextReviewAt: now.toISOString() })
    });

    await expect(getDueReviewItems([{ cardId: 'dueNow' }])).resolves.toEqual([
      { cardId: 'dueNow' }
    ]);
  });

  it('lists due Cards most overdue first, keeping item order for equal times', async () => {
    jest.setSystemTime(clock.dueNow());
    await saveReviewState({
      recent: buildCardReviewState({ nextReviewAt: clock.pastDue().toISOString() }),
      tied: buildCardReviewState({ nextReviewAt: clock.pastDue().toISOString() }),
      oldest: buildCardReviewState({ nextReviewAt: clock.reviewStart().toISOString() })
    });

    const items = [{ cardId: 'recent' }, { cardId: 'tied' }, { cardId: 'oldest' }];
    const due = await getDueReviewItems(items);

    expect(due.map((i) => i.cardId)).toEqual(['oldest', 'recent', 'tied']);
  });
});

describe('getWeakItems', () => {
  it('excludes items with no Card review state', async () => {
    const items = [{ cardId: 'never-reviewed' }];
    expect(await getWeakItems(items)).toEqual([]);
  });

  it('excludes Cards with no recorded lapses', async () => {
    await saveReviewState({ cleanCard: buildCardReviewState() });

    const items = [{ cardId: 'cleanCard' }];
    expect(await getWeakItems(items)).toEqual([]);
  });

  it('includes Cards with at least one lapse, sorted descending by lapse count', async () => {
    await saveReviewState({
      oneLapse: buildCardReviewState({ lapses: 1 }),
      threeLapses: buildCardReviewState({ lapses: 3 })
    });

    const items = [{ cardId: 'oneLapse' }, { cardId: 'threeLapses' }];
    const weak = await getWeakItems(items);

    expect(weak.map((i) => i.cardId)).toEqual(['threeLapses', 'oneLapse']);
    expect(weak[0].reviewMeta.lapses).toBe(3);
  });
});
