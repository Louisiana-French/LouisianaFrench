// The one list of what a count of a step may say. It must match docs/privacy-and-data.md.
// A count with any other name, word or key is not sent.
export const STORIES = [
  'open_home',
  'answer_saved',
  'lesson_finished',
  'mistake_review_finished',
  'daily_review',
  'word_audio',
  'speech_practice',
  'progress_read',
  'card_ids_moved'
] as const;
export const OUTCOMES = ['worked', 'failed', 'refused'] as const;
export const LANGUAGES = ['cajun', 'kreole'] as const;

export type Story = (typeof STORIES)[number];
export type Outcome = (typeof OUTCOMES)[number];
export type StoryLanguage = (typeof LANGUAGES)[number];
export type StoryCount = { story: Story; outcome: Outcome; language?: StoryLanguage };

const KEYS = ['story', 'outcome', 'language'];
const has = (list: readonly string[], value: unknown) => typeof value === 'string' && list.includes(value);

// A new object with only the listed words, or null. Each value is read once, so what was checked
// is what is sent. It throws on an object that throws when read.
export function listedCount(count: unknown): StoryCount | null {
  if (!count || typeof count !== 'object' || Array.isArray(count)) return null;
  if (!Object.keys(count).every((key) => KEYS.includes(key))) return null;
  const { story, outcome, language }: { story?: unknown; outcome?: unknown; language?: unknown } = count;
  if (!has(STORIES, story) || !has(OUTCOMES, outcome)) return null;
  if (language !== undefined && !has(LANGUAGES, language)) return null;
  const listed: Record<string, unknown> = { story, outcome };
  if (language !== undefined) listed.language = language;
  return listed as StoryCount;
}
