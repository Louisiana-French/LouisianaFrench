import { AppState } from 'react-native';

import { countStory } from './reporting';
import { LANGUAGES, type StoryLanguage } from './stories';

const LIMIT_MS = 10000;

let timer: ReturnType<typeof setTimeout> | undefined;
let appState: { remove: () => void } | undefined;
let began = false;
let settled = false;

function settle(outcome: 'worked' | 'failed', language?: unknown): void {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  appState?.remove();
  // A stored Language the app does not know must not cost the launch its count.
  const known = LANGUAGES.find((listed) => listed === language) as StoryLanguage | undefined;
  countStory(known ? { story: 'open_home', outcome, language: known } : { story: 'open_home', outcome });
}

function limit(): void {
  clearTimeout(timer);
  timer = setTimeout(() => settle('failed'), LIMIT_MS);
}

// The step "open the app and reach Home", for app health reports. Call when the app starts: a
// launch that shows neither Home nor the Language choice within 10 seconds counts as failed.
// Time in the background does not count: the 10 seconds start again when the app comes back.
export function launchBegan(): void {
  if (settled || began) return;
  began = true;
  limit();
  appState = AppState.addEventListener('change', (state) => {
    if (settled) return;
    if (state === 'active') limit();
    else clearTimeout(timer);
  });
}

// Call when Home has loaded, with its Language, or when the Language choice is shown. Only the
// first call in a launch counts.
export function launchReached(language?: unknown): void {
  settle('worked', language);
}
