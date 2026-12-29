import { createAudioPlayer } from 'expo-audio';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { getAudioSource } from '../../data/audioManifest';
import { press } from '../../test/activityInteractions';
import { fixtureActivities } from '../../test/fixtures/catalog/activities';
import ActivityRenderer from '../ActivityRenderer';

jest.mock('../../data/audioManifest', () => ({
  getAudioSource: jest.fn((language, key) => `${language} ${key}`)
}));

const user = { press: async (element) => fireEvent.press(element) };
const { listening, multipleChoice, typing, sentenceBuild, matchPairs, selectMultiple } = fixtureActivities;
const type = (text) => fireEvent.changeText(screen.getByTestId('activity-answer'), text);
const wrongOption = ({ options, answer }) => options.find((option) => option !== answer);

async function tapThenCheck(...labels) {
  for (const label of labels) await press(user, label);
  createAudioPlayer.mockClear();
  await press(user, 'Check');
}

async function matchAll(pairs) {
  for (const { left, right } of pairs) {
    await press(user, left);
    await press(user, right);
  }
}

// Each question, and how to give it a right and a wrong answer. Taps on an option may play that
// option's Word, so only what plays from the last step on is counted.
const questions = [
  ['choice', multipleChoice,
    () => tapThenCheck(multipleChoice.answer),
    () => tapThenCheck(wrongOption(multipleChoice))],
  ['select all', selectMultiple,
    () => tapThenCheck(...selectMultiple.answers),
    () => tapThenCheck(selectMultiple.answers[0])],
  ['listening', listening,
    () => tapThenCheck(listening.answer),
    () => tapThenCheck(wrongOption(listening))],
  ['typing', typing,
    async () => { type(typing.answer); await press(user, 'Check'); },
    async () => { type('zzz'); await press(user, 'Check'); }],
  ['build', { ...sentenceBuild, audioKey: 'sentence' },
    () => tapThenCheck(...sentenceBuild.answerTokens),
    () => tapThenCheck(...[...sentenceBuild.answerTokens].reverse())],
  ['match', { ...matchPairs, pairs: matchPairs.pairs.map((pair) => ({ ...pair, audioKey: undefined })) },
    () => matchAll(matchPairs.pairs),
    async () => { await press(user, matchPairs.pairs[0].left); await press(user, matchPairs.pairs[1].right); }]
];

describe('sounds when a question is answered', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  function show(activity) {
    render(
      <ActivityRenderer
        activity={activity}
        language="cajun"
        onCorrect={() => {}}
        onWrong={() => {}}
        testIDPrefix="activity"
      />
    );
    // A listening question has started its Word by now.
    jest.advanceTimersByTime(1000);
    createAudioPlayer.mockClear();
  }
  const played = () => {
    jest.advanceTimersByTime(1000);
    return createAudioPlayer.mock.calls.map(([source]) => source);
  };

  it.each(questions)('%s: a right answer plays nothing but the built sentence', async (name, activity, answerRight) => {
    show(activity);
    await answerRight();
    expect(screen.getByText('Correct!')).toBeOnTheScreen();
    expect(played()).toEqual(name === 'build' ? [getAudioSource('cajun', 'sentence')] : []);
  });

  it.each(questions)('%s: a wrong answer plays nothing', async (name, activity, _, answerWrong) => {
    show(activity);
    await answerWrong();
    expect(screen.getByText('Not quite')).toBeOnTheScreen();
    expect(played()).toEqual([]);
  });

  it.each(questions)('%s: Skip plays nothing', async (name, activity) => {
    show(activity);
    await press(user, 'Skip');
    expect(screen.getByText('Skipped')).toBeOnTheScreen();
    expect(played()).toEqual([]);
  });
});
