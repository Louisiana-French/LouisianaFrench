// Every log line the app may send with app health reports. A line is one of these codes and a
// level, with no free text, so a line cannot carry a name, an answer or an error message.
// docs/privacy-and-data.md lists the same codes, and a test fails when the two differ.
export const LOG_CODES = [
  'account_link_failed',
  'activity_advance_failed',
  'audio_setup_failed',
  'card_id_pass_not_noted',
  'card_ids_not_moved',
  'due_cards_load_failed',
  'first_language_not_saved',
  'home_load_failed',
  'identity_load_failed',
  'identity_reload_failed',
  'language_load_failed',
  'language_not_saved',
  'last_unit_not_saved',
  'leaderboard_load_failed',
  'leaderboard_not_saved',
  'mistakes_load_failed',
  'new_word_not_saved',
  'old_card_not_removed',
  'old_reviews_not_removed',
  'progress_copy_failed',
  'reduce_motion_unread',
  'saved_language_load_failed',
  'unit_note_not_marked',
  'unit_preface_load_failed',
  'word_progress_load_failed'
] as const;
export const LOG_LEVELS = ['warn', 'error'] as const;

export type LogCode = (typeof LOG_CODES)[number];
export type LogLevel = (typeof LOG_LEVELS)[number];
export type LogLine = { code: LogCode; level: LogLevel };

const has = (list: readonly string[], value: unknown) => typeof value === 'string' && list.includes(value);

// A new line with only a listed code and level, or null.
export function listedLog(code: unknown, level: unknown): LogLine | null {
  if (!has(LOG_CODES, code) || !has(LOG_LEVELS, level)) return null;
  return { code: code as LogCode, level: level as LogLevel };
}
