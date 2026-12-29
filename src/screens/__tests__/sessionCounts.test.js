import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, screen, within } from '@testing-library/react-native';
import { createAudioPlayer } from 'expo-audio';

import * as audioManifest from '../../data/audioManifest';
import { startReporting } from '../../reporting/reporting';
import { answer, failWrites, openHome, openLesson, play, routeNames, settle } from '../../test/playApp';
import { setupAppTests } from '../../test/setupAppTest';

setupAppTests();
jest.setTimeout(30000);

const ID = 'cajun_u01_l01';
const MISSED = 1;

let sender;
let warned;
let writes;
beforeEach(async () => {
  warned = jest.spyOn(console, 'warn').mockImplementation(() => {});
  sender = { close: jest.fn(async () => {}), count: jest.fn() };
  await AsyncStorage.setItem('lf_reports_choice', 'yes');
  await startReporting(async () => sender);
});
afterEach(async () => {
  writes?.restore();
  writes = null;
  warned.mockRestore();
  await startReporting();
});

// How often each step was counted, as "step outcome": times. Steps counted by storage, and Home's
// own step, are left out.
function counted({ audio = false } = {}) {
  const tally = {};
  for (const [count] of sender.count.mock.calls) {
    if (['progress_read', 'card_ids_moved', 'open_home'].includes(count.story)) continue;
    if ((count.story === 'word_audio') !== audio) continue;
    expect(count).toEqual({ story: count.story, outcome: count.outcome, language: 'cajun' });
    const name = `${count.story} ${count.outcome}`;
    tally[name] = (tally[name] ?? 0) + 1;
  }
  return tally;
}

async function start() {
  const app = await openHome();
  return { ...app, lesson: await openLesson(app.navigationRef, 'cajun', ID) };
}

describe('steps counted for app health reports in a Session', () => {
  it('counts each answer, the finished Lesson and the finished Mistake Review once', async () => {
    const { navigationRef, lesson } = await start();
    await play(lesson, { skip: MISSED });
    await answer(lesson.activities[MISSED]);

    expect(routeNames(navigationRef)).toEqual(['Home', 'LessonComplete']);
    expect(counted()).toEqual({
      'answer_saved worked': lesson.activities.length + 1,
      'lesson_finished worked': 1,
      'mistake_review_finished worked': 1
    });
  });

  it('counts a Lesson whose save fails once as failed, then once as worked after the retry', async () => {
    const { navigationRef, lesson } = await start();
    await play(lesson, { stopBefore: 1 });
    writes = failWrites('lf_lesson_progress');
    await answer(lesson.activities.at(-1));
    expect(routeNames(navigationRef)).toEqual(['Home', 'Lesson']);

    fireEvent.press(within(screen.getAllByTestId('activity-scroll').at(-1)).getByText('Next Question'));
    await settle();

    expect(routeNames(navigationRef)).toEqual(['Home', 'LessonComplete']);
    expect(counted()).toEqual({
      'answer_saved worked': lesson.activities.length,
      'lesson_finished failed': 1,
      'lesson_finished worked': 1
    });
  });

  it('counts a Word\'s Audio as worked when the player takes the clip, and as failed when it throws', async () => {
    await start();
    await settle();
    // The first Card plays its Word when it opens.
    const opened = counted({ audio: true })['word_audio worked'];
    expect(opened).toBe(1);

    fireEvent.press(screen.getByLabelText('Play audio: Bonjour!'));
    await settle();
    expect(counted({ audio: true })).toEqual({ 'word_audio worked': 2 });

    createAudioPlayer.mockImplementationOnce(() => {
      throw new Error('no player');
    });
    fireEvent.press(screen.getByLabelText('Play audio: Bonjour!'));
    await settle();

    expect(counted({ audio: true })).toEqual({ 'word_audio worked': 2, 'word_audio failed': 1 });
  });

  it('counts a clip that the Catalog names but the app does not have as failed, without a player', async () => {
    await start();
    await settle();
    createAudioPlayer.mockClear();
    const missing = jest.spyOn(audioManifest, 'getAudioSource').mockReturnValueOnce(null);

    fireEvent.press(screen.getByLabelText('Play audio: Bonjour!'));
    await settle();
    missing.mockRestore();

    expect(counted({ audio: true })).toEqual({ 'word_audio worked': 1, 'word_audio failed': 1 });
    expect(createAudioPlayer).not.toHaveBeenCalled();
  });
});
