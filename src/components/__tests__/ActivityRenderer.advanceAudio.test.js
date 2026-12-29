import { createAudioPlayer } from 'expo-audio';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import ActivityRenderer from '../ActivityRenderer';

/**
 * Feedback loop for #335: advancing while Word Audio is still playing must
 * stop that clip before the next Activity can mount/play. Today Audio is only
 * released on unmount or replay, so Continue leaves it playing through the
 * LessonRunner outcome + transition delay — the Android silence symptom.
 */
describe('ActivityRenderer advance while Word Audio is playing (#335)', () => {
  const introActivity = {
    cardId: 'test:intro-advance-audio',
    type: 'intro_card',
    target: 'Bonjour',
    english: 'Hello',
    audioKey: 'u01_w0001_lf'
  };

  function players() {
    return createAudioPlayer.mock.results.map((result) => result.value);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('stops and releases autoplaying Word Audio as soon as Continue is pressed', () => {
    const onCorrect = jest.fn();
    render(
      <ActivityRenderer
        language="cajun"
        activity={introActivity}
        onCorrect={onCorrect}
        onWrong={jest.fn()}
      />
    );
    act(() => jest.advanceTimersByTime(500));

    const [autoplay] = players();
    expect(autoplay).toMatchObject({ playing: true, released: false });

    fireEvent.press(screen.getByText('Continue'));

    expect(onCorrect).toHaveBeenCalled();
    // Bug today: still playing until unmount. Fix: released on Continue.
    expect(autoplay).toMatchObject({
      playing: false,
      registered: false,
      released: true
    });
  });

  it('stops and releases the sentence when Next Question is pressed after a right build answer', () => {
    const onCorrect = jest.fn();
    render(
      <ActivityRenderer
        language="cajun"
        activity={{
          cardId: 'test:build-advance-audio',
          type: 'sentence_build',
          prompt: "Build: 'hello friend'",
          english: 'hello friend',
          answer: 'Bonjour ami',
          answerTokens: ['Bonjour', 'ami'],
          words: ['Bonjour', 'ami'],
          audioKey: 'u01_w0001_lf'
        }}
        onCorrect={onCorrect}
        onWrong={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText('Bonjour'));
    fireEvent.press(screen.getByText('ami'));
    fireEvent.press(screen.getByText('Check'));
    expect(screen.getByText('Correct!')).toBeOnTheScreen();
    expect(players()).toEqual([expect.objectContaining({ playing: true, released: false })]);

    fireEvent.press(screen.getByText('Next Question'));

    expect(onCorrect).toHaveBeenCalled();
    expect(players()).toEqual([
      expect.objectContaining({ playing: false, registered: false, released: true })
    ]);
  });
});
