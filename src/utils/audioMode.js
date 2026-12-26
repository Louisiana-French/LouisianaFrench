import { setAudioModeAsync } from 'expo-audio';

// Each call replaces the whole mode, so every caller sets all of it: a missing
// interruptionMode would no longer lower other apps' sound.
export function setAppAudioMode({ recording = false } = {}) {
  return setAudioModeAsync({
    allowsRecording: recording,
    playsInSilentMode: true,
    shouldPlayInBackground: false,
    interruptionMode: 'duckOthers',
    shouldRouteThroughEarpiece: false
  });
}
