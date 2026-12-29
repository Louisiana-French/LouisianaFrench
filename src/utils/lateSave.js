import { DeviceEventEmitter } from 'react-native';

const SAVED_LATE = 'progressSavedLate';

// Back closes a study screen at once, even while its last answer is still being saved.
// The screen asks this after the save, before it opens the next one: replace() from a closed
// screen takes over whatever is open. Home may have loaded before the save ended, so it loads again.
export function closedDuringSave(navigation) {
  if (navigation.isFocused()) return false;
  DeviceEventEmitter.emit(SAVED_LATE);
  return true;
}

export const onSavedLate = (listener) => DeviceEventEmitter.addListener(SAVED_LATE, listener);
