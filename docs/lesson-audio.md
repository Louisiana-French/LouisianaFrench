# Lesson Audio

Word Audio during a Lesson (or Daily Review) uses `expo-audio` players created in `ActivityRenderer`'s `useAudio` hook.

Each Word's `audioKey` resolves through `audioManifest` to one bundled mp3 under `assets/audio/<language>/`. Catalog row text and the spoken body must stay paired: a correct key with a swapped recording still plays the wrong phrase. Unit 5 Louisiana French `u05_w0010_lf` (cards) and `u05_w0012_lf` (dog) were corrected that way in #198; `src/data/__tests__/unit5LfAudioAssets.test.js` pins Catalog mapping and the file-body SHA-256 for that pair.

## When a Word plays

New word and Listening play their Word by themselves, 500 ms after they open. A typing question stays silent, because the Word is the answer: it plays only when the learner taps **Tap to hear the word**. A build question plays its sentence after a right answer.

## No answer sounds

A right, wrong or skipped answer makes no sound of its own. The screen shows the result, and a screen reader announces it. The short right and wrong tones that the app had were taken out in 1.0.6. `src/components/__tests__/answerSounds.test.js` fails if an answer plays anything but the sentence of a build question.

## Stopping on advance (#335)

Players are released when:

1. The learner taps **Continue** / **Next Question** (before the session records the outcome or runs the transition animation).
2. The same Activity plays a new clip (replay / another option).
3. The Activity unmounts.
4. The Lesson session calls `stopLessonAudio()` as a safety net when advancing the Activity index.

Without (1), Word Audio kept playing through `recordActivityOutcome` and the ~160ms fade. On Android that leftover native player can block the next Activity's play so the next clip is silent.

`src/utils/audioPlayer.js` tracks the active Word player so `stopLessonAudio()` can tear it down even after a React remount race.
