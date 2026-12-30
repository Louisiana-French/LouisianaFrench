import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen } from '@testing-library/react-native';

import { fixtureActivities } from '../test/fixtures/catalog/activities';
import { clock } from '../test/fixtures/clock';
import { buildCardReviewState } from '../test/fixtures/learnerProgress/cardBuilder';
import {
  pendingMistakes,
  wordMastery
} from '../test/fixtures/learnerProgress/learnerProgressFixtures';
import { seedAsyncStorage } from '../test/fixtures/learnerProgress/seedAsyncStorage';
import { renderApp } from '../test/renderApp';
import { setupAppTests } from '../test/setupAppTest';
import { recordActivityOutcome } from '../utils/activityOutcome';
import { __test as appClock } from '../utils/clock';
import { recordStudyAndXp } from '../utils/storage';

// The saved Cards are in the Catalog too: at start the app removes review records of other Cards.
jest.mock('../data/lessonLoader', () => {
  const { fixtureCatalog } = require('../test/fixtures/catalog/activities');
  const savedCards = Array.from({ length: 1400 }, (_, index) => ({
    cardId: `saved:cajun:card-${String(index).padStart(4, '0')}`
  }));
  return {
    ...fixtureCatalog,
    getAllActivities: (language) => [...fixtureCatalog.getAllActivities(language), ...savedCards]
  };
});

// Counts the storage work behind each action, because time is too noisy to check in CI.
// Every read or write moves the whole saved value, so an extra one on lf_review_state or
// lf_word_progress slows each answer down for the learners who practised the most.
// If a change needs more work, update the expected numbers in the same pull request.

setupAppTests();
beforeEach(() => appClock.setClockSource(clock.dueNow));
afterEach(() => appClock.reset());

// The shipped Catalogs hold about 1,400 Cards and 370 Words in the two Languages together.
const SAVED_CARDS = [0, 700, 1400];
const mistake = pendingMistakes.cajun.greetingChoice;

async function seedLearner(cards) {
  const ids = Array.from({ length: cards }, (_, index) => String(index).padStart(4, '0'));
  await AsyncStorage.clear();
  await seedAsyncStorage({
    pendingMistakes: { cajun: { [mistake.cardId]: mistake } },
    reviewState: Object.fromEntries(ids.map((id) => [`saved:cajun:card-${id}`, buildCardReviewState()])),
    wordProgress: Object.fromEntries(
      ids.slice(0, cards / 4).map((id) => [`cajun:saved_w${id}`, wordMastery.mastered])
    )
  });
}

function tally(keys) {
  const counts = new Map();
  keys.forEach((key) => counts.set(key, (counts.get(key) || 0) + 1));
  return [...counts].map(([key, count]) => (count > 1 ? `${key} x${count}` : key)).sort();
}

async function measure(run) {
  const reads = [];
  const writes = [];
  let characters = 0;
  // The mock's getItem and setItem call these two, so wrapping them counts single and batched work.
  const multiGet = AsyncStorage.multiGet.getMockImplementation();
  const multiSet = AsyncStorage.multiSet.getMockImplementation();
  AsyncStorage.multiGet.mockImplementation(async (keys, ...rest) => {
    const pairs = await multiGet(keys, ...rest);
    pairs.forEach(([key, value]) => {
      reads.push(key);
      characters += value?.length ?? 0;
    });
    return pairs;
  });
  AsyncStorage.multiSet.mockImplementation(async (pairs, ...rest) => {
    pairs.forEach(([key, value]) => {
      writes.push(key);
      characters += value.length;
    });
    return multiSet(pairs, ...rest);
  });
  try {
    await run();
  } finally {
    AsyncStorage.multiGet.mockImplementation(multiGet);
    AsyncStorage.multiSet.mockImplementation(multiSet);
  }
  return { reads: tally(reads), writes: tally(writes), thousandChars: Math.round(characters / 1000) };
}

function open(route, landmark, params) {
  return async () => {
    renderApp({ initialRouteName: route, initialParams: { language: 'cajun', ...params } });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByTestId(landmark)).toBeOnTheScreen();
    screen.unmount();
  };
}

// Stops before the Loading screen's fade ends, so Home's own reads are not counted.
async function launch() {
  renderApp();
  await act(async () => {
    await jest.advanceTimersByTimeAsync(2600);
  });
  screen.unmount();
}

const answer = (sessionKind, wasCorrect) => () =>
  recordActivityOutcome({
    sessionKind,
    language: 'cajun',
    activity: fixtureActivities.multipleChoice,
    wasCorrect,
    userAnswer: 'Merci',
    lessonId: 'fixture_cajun_u01_l01',
    isLastActivity: false
  });

// A Lesson does not wait for the XP log, so the count does.
async function saveXp() {
  await recordStudyAndXp('cajun', 10);
  await jest.advanceTimersByTimeAsync(0);
}

const progress = ['lf_review_state', 'lf_word_progress'];
const progressAndMistakes = ['lf_pending_mistakes', ...progress];
const homeReads = [
  'lf_daily_review_log_v2_cajun',
  'lf_daily_review_migrated',
  'lf_last_worked_unit',
  'lf_lesson_progress x2',
  'lf_pending_mistakes',
  'lf_practice_log',
  'lf_profile_cajun',
  'lf_profile_migrated',
  'lf_review_state x3',
  'lf_word_progress x2',
  'lf_xp_queue_v1'
];

// thousandChars: thousands of characters read and written, for each entry of SAVED_CARDS.
const ACTIONS = [
  ['launch', {
    run: launch,
    reads: ['lf_default_language', 'lf_has_selected_language', 'lf_lesson_progress', 'lf_pending_mistakes', 'lf_review_state'],
    writes: ['lf_card_id_migration'],
    thousandChars: [0, 88, 175]
  }],
  ['the first Home after an install', {
    run: open('Home', 'home-scroll'),
    reads: [...homeReads, 'lf_daily_review_log', 'lf_default_language x2', 'lf_profile'].sort(),
    writes: ['lf_daily_review_migrated', 'lf_profile_migrated'],
    thousandChars: [0, 288, 576]
  }],
  ['Home', {
    before: open('Home', 'home-scroll'),
    run: open('Home', 'home-scroll'),
    reads: homeReads,
    writes: [],
    thousandChars: [0, 288, 576]
  }],
  ['opening a Lesson', {
    run: open('Lesson', 'lesson-activity-shell', { lessonId: 'fixture_cajun_u01_l01' }),
    reads: ['lf_last_worked_unit', 'lf_review_state'],
    writes: ['lf_last_worked_unit'],
    thousandChars: [0, 88, 175]
  }],
  ['a right answer in a Lesson', {
    run: answer('lesson', true),
    reads: progress,
    writes: progress,
    thousandChars: [0, 201, 401]
  }],
  ['a wrong answer in a Lesson', {
    run: answer('lesson', false),
    reads: progressAndMistakes,
    writes: progressAndMistakes,
    thousandChars: [1, 201, 402]
  }],
  ['a right answer in Daily Review', {
    run: answer('dailyReview', true),
    reads: progressAndMistakes,
    writes: progressAndMistakes,
    thousandChars: [0, 201, 402]
  }],
  ['a wrong answer in Daily Review', {
    run: answer('dailyReview', false),
    reads: progressAndMistakes,
    writes: progressAndMistakes,
    thousandChars: [1, 201, 402]
  }],
  ['saving XP and the streak', {
    run: saveXp,
    reads: ['lf_default_language', 'lf_profile', 'lf_profile_cajun', 'lf_profile_migrated', 'lf_xp_queue_v1'],
    writes: ['lf_profile_cajun', 'lf_profile_migrated', 'lf_xp_queue_v1'],
    thousandChars: [0, 0, 0]
  }],
  // The XP log keeps 14 days, so it is this long only after 140 awards a day.
  ['saving XP with the longest XP log', {
    before: async () => {
      await saveXp();
      const [event] = JSON.parse(await AsyncStorage.getItem('lf_xp_queue_v1'));
      await AsyncStorage.setItem('lf_xp_queue_v1', JSON.stringify(Array(1999).fill(event)));
    },
    run: saveXp,
    reads: ['lf_profile_cajun', 'lf_profile_migrated', 'lf_xp_queue_v1'],
    writes: ['lf_profile_cajun', 'lf_xp_queue_v1'],
    thousandChars: [636, 636, 636]
  }],
  ['opening Daily Review', {
    run: open('DailyReview', 'daily-review-empty'),
    reads: ['lf_lesson_progress', 'lf_review_state x3', 'lf_word_progress'],
    writes: [],
    thousandChars: [0, 275, 551]
  }],
  ['opening Mistake Review', {
    run: open('MistakeReview', 'mistake-review-screen', { source: 'home' }),
    reads: ['lf_pending_mistakes'],
    writes: [],
    thousandChars: [0, 0, 0]
  }],
  ['opening the Dictionary', {
    run: open('Dictionary', 'dictionary-screen'),
    reads: ['lf_word_progress'],
    writes: [],
    thousandChars: [0, 13, 26]
  }],
  ['opening Daily Speech Practice', {
    run: open('Advanced', 'speech-practice-hub', { scored: true }),
    reads: ['lf_lesson_progress', 'lf_word_progress'],
    writes: [],
    thousandChars: [0, 13, 26]
  }]
];

describe('storage work', () => {
  it.each(ACTIONS)('%s', async (_name, { before, run, reads, writes, thousandChars }) => {
    const measured = [];
    for (const cards of SAVED_CARDS) {
      await seedLearner(cards);
      await before?.();
      measured.push(await measure(run));
    }

    expect(measured).toEqual(thousandChars.map((size) => ({ reads, writes, thousandChars: size })));
  });
});
