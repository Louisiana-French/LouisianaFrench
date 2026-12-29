# Lesson Audio

Word Audio and feedback tones during a Lesson (or Daily Review) use `expo-audio` players created in `ActivityRenderer`'s `useAudio` hook.

Each Word's `audioKey` resolves through `audioManifest` to one bundled mp3 under `assets/audio/<language>/`. Catalog row text and the spoken body must stay paired: a correct key with a swapped recording still plays the wrong phrase. Unit 5 Louisiana French `u05_w0010_lf` (cards) and `u05_w0012_lf` (dog) were corrected that way in #198; `src/data/__tests__/unit5LfAudioAssets.test.js` pins Catalog mapping and the file-body SHA-256 for that pair.

## When a Word plays

New word and Listening play their Word by themselves, 500 ms after they open. A typing question stays silent, because the Word is the answer: it plays only when the learner taps **Tap to hear the word**. A build question plays its sentence after a right answer.

## Feedback tones

The right and wrong tones are `assets/audio/feedback/correct.wav` and `wrong.wav`: 0.12 seconds each, a little softer than the Word clips. The right tone is 880 Hz. The wrong tone is 220 Hz with 440, 660 and 880 Hz on top, because a phone speaker hardly plays 220 Hz alone. They were made with ffmpeg:

```sh
F='min(1\,t/0.005)*min(1\,(0.12-t)/0.03)'
ffmpeg -f lavfi -i "aevalsrc=0.2*sin(2*PI*880*t)*$F:s=22050:d=0.12" -fflags +bitexact -flags:a +bitexact correct.wav
ffmpeg -f lavfi -i "aevalsrc=(0.14*sin(2*PI*220*t)+0.1*sin(2*PI*440*t)+0.1*sin(2*PI*660*t)+0.06*sin(2*PI*880*t))*$F:s=22050:d=0.12" -fflags +bitexact -flags:a +bitexact wrong.wav
```

`src/components/__tests__/feedbackTones.test.js` checks that each file is whole. Up to 1.0.6 the tones were text inside `ActivityRenderer`, cut off after 0.002 seconds.

## Stopping on advance (#335)

Players are released when:

1. The learner taps **Continue** / **Next Question** (before the session records the outcome or runs the transition animation).
2. The same Activity plays a new clip (replay / another option).
3. The Activity unmounts.
4. The Lesson session calls `stopLessonAudio()` as a safety net when advancing the Activity index.

Without (1), Word Audio kept playing through `recordActivityOutcome` and the ~160ms fade. On Android that leftover native player can block the next Activity's play so the next clip is silent.

`src/utils/audioPlayer.js` tracks the active Word and feedback players so `stopLessonAudio()` can tear them down even after a React remount race.
