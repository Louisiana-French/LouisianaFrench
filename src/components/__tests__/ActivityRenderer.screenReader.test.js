import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { press } from '../../test/activityInteractions';
import { fixtureActivities } from '../../test/fixtures/catalog/activities';
import ActivityRenderer from '../ActivityRenderer';

const user = { press: async (element) => fireEvent.press(element) };
const { listening, typing, multipleChoice: choice, sentenceBuild: build, matchPairs: match } = fixtureActivities;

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
}

const spoken = () =>
  AccessibilityInfo.announceForAccessibilityWithOptions.mock.calls.map(([text]) => text);
const type = (text) => fireEvent.changeText(screen.getByTestId('activity-answer'), text);

beforeEach(() => jest.clearAllMocks());

describe('what a screen reader says after an answer', () => {
  it('says nothing before the answer is checked, then "Correct" once', async () => {
    show(typing);
    type(typing.answer);
    expect(spoken()).toEqual([]);
    await press(user, 'Check');
    await press(user, 'Next Question');
    expect(spoken()).toEqual(['Correct']);
  });

  it('says the other right forms after one of several', async () => {
    show({ ...typing, answer: 'content, contente', acceptedAnswers: ['content', 'contente'] });
    type('content');
    await press(user, 'Check');
    expect(spoken()).toEqual(['Correct. Also: contente']);
  });

  it('gives the hint after the first wrong try and the answer after the second', async () => {
    show(typing);
    type('zzz');
    await press(user, 'Check');
    const hint = `Starts with: ${typing.answer.slice(0, 3)}…`;
    expect(spoken()).toEqual([`Not quite. ${hint}`]);
    await press(user, 'Try Again');
    await press(user, 'Check');
    expect(spoken()).toEqual([`Not quite. ${hint}`, `Not quite. Answer: ${typing.answer}`]);
  });

  it('gives the answer after Skip', async () => {
    show(choice);
    await press(user, 'Skip');
    expect(spoken()).toEqual([`Skipped. Answer: ${choice.answer}`]);
  });

  it('gives the right pairs after a second wrong pair', async () => {
    show(match);
    const [first, second] = match.pairs;
    for (const button of ['Try Again', 'Continue']) {
      await press(user, first.left, { testID: /^activity-choice-\d+$/ });
      await press(user, second.right, { testID: /^activity-choice-right-\d+$/ });
      if (button === 'Try Again') await press(user, button);
    }
    const pairs = match.pairs.map(({ left, right }) => `${left}, ${right}`).join('; ');
    expect(spoken()).toEqual(['Not quite', `Not quite. Answer: ${pairs}`]);
  });

  it('has no live region that would say the feedback a second time', async () => {
    show(typing);
    type(typing.answer);
    await press(user, 'Check');
    const live = screen.root.findAll(
      ({ props }) => props.accessibilityLiveRegion || props['aria-live'] || props.accessibilityRole === 'alert'
    );
    expect(live).toHaveLength(0);
  });
});

describe('controls for a screen reader', () => {
  it.each([['multiple choice', choice], ['listening', listening]])('marks the chosen option in %s', async (_name, activity) => {
    show(activity);
    expect(screen.queryAllByRole('button', { selected: true })).toHaveLength(0);
    await press(user, activity.answer, { testID: /^activity-choice-\d+$/ });
    expect(screen.getAllByRole('button', { selected: true })).toHaveLength(1);
    expect(screen.getByRole('button', { name: activity.answer, selected: true })).toBeOnTheScreen();
  });

  it('presents word chips as buttons, picked or not', async () => {
    show(build);
    const [word] = build.answerTokens;
    expect(screen.getByRole('button', { name: word })).toBeOnTheScreen();
    await press(user, word, { testID: /^activity-choice-\d+$/ });
    expect(screen.getByRole('button', { name: word })).toBeOnTheScreen();
  });

  it('presents the hint words of a typing question as buttons', async () => {
    show(typing);
    await press(user, 'Hints');
    await press(user, 'More hints');
    for (const word of new Set(typing.answer.split(/\s+/))) {
      expect(screen.getAllByRole('button', { name: word }).length).toBeGreaterThan(0);
    }
  });
});
