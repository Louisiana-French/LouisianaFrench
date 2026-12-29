import { countStory } from './reporting';
import type { StoryLanguage } from './stories';

const LIMIT_MS = 10000;

let timer: ReturnType<typeof setTimeout> | undefined;
let settled = false;

function settle(outcome: 'worked' | 'failed', language?: StoryLanguage): void {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  countStory(language ? { story: 'open_home', outcome, language } : { story: 'open_home', outcome });
}

// The step "open the app and reach Home", for app health reports. Call when the app starts: a
// launch that shows neither Home nor the Language choice within 10 seconds counts as failed.
export function launchBegan(): void {
  if (settled || timer) return;
  timer = setTimeout(() => settle('failed'), LIMIT_MS);
}

// Call when Home has loaded, with its Language, or when the Language choice is shown. Only the
// first call in a launch counts.
export function launchReached(language?: StoryLanguage): void {
  settle('worked', language);
}
