import { countStory } from '../reporting/reporting';
import { LANGUAGES } from '../reporting/stories';

// release() stops and frees the native player on iOS and Android. remove() must
// run first: release() does not take the player out of Android's player list,
// and any call after release() throws. pause() is avoided because on iOS it
// schedules an audio session shutdown that can silence the next player.

// Module-level lesson Audio slot: one Word clip and one feedback tone at a time.
// Continue / Next release through the Activity's ref; this slot also lets the
// Lesson session stop Audio that would otherwise keep playing until unmount
// (Android can then block the next Activity's play) — #335.
let activeWordPlayer = null;
let activeFxPlayer = null;

export function releaseAudioPlayer(playerRef) {
  const player = playerRef.current;
  playerRef.current = null;
  if (!player) return;

  clearActive(player);
  tearDown(player);
}

export function trackLessonWordPlayer(player) {
  if (activeWordPlayer && activeWordPlayer !== player) {
    tearDown(activeWordPlayer);
  }
  activeWordPlayer = player;
}

export function trackLessonFxPlayer(player) {
  if (activeFxPlayer && activeFxPlayer !== player) {
    tearDown(activeFxPlayer);
  }
  activeFxPlayer = player;
}

export function stopLessonAudio() {
  const word = activeWordPlayer;
  const fx = activeFxPlayer;
  activeWordPlayer = null;
  activeFxPlayer = null;
  if (word) tearDown(word);
  if (fx) tearDown(fx);
}

function clearActive(player) {
  if (activeWordPlayer === player) activeWordPlayer = null;
  if (activeFxPlayer === player) activeFxPlayer = null;
}

function tearDown(player) {
  try {
    player.remove();
  } catch (error) {
    warn('remove', error);
  }
  try {
    player.release();
  } catch (error) {
    warn('release', error);
  }
}

function warn(step, error) {
  if (__DEV__) console.warn(`Could not ${step} audio player`, error);
}

// For app health reports: one try to play a Word's clip. Worked means the player took the clip and
// play() returned; it does not yet prove that sound came out. Failed means the player threw, or a
// clip that the Catalog names is missing.
export function countWordAudio(outcome, language) {
  countAudioStep('word_audio', outcome, language);
}

// For app health reports: one try to record in Speech Practice. Worked means a take was kept,
// failed means the recorder or the permission request threw, the take never started or it left no
// file, and
// refused means the learner did not allow the microphone. A take the learner drops or that is
// too short counts nothing.
export function countSpeechPractice(outcome, language) {
  countAudioStep('speech_practice', outcome, language);
}

function countAudioStep(story, outcome, language) {
  // A Language the app does not know must not cost the count.
  countStory(LANGUAGES.includes(language) ? { story, outcome, language } : { story, outcome });
}
