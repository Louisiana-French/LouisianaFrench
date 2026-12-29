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

export function isListed(count: unknown): count is StoryCount {
  if (!count || typeof count !== 'object' || Array.isArray(count)) return false;
  const found: Record<string, unknown> = { ...count };
  return (
    Object.keys(found).every((key) => KEYS.includes(key)) &&
    has(STORIES, found.story) &&
    has(OUTCOMES, found.outcome) &&
    (found.language === undefined || has(LANGUAGES, found.language))
  );
}
