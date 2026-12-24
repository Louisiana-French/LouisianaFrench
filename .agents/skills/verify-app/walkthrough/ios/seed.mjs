// Writes saved progress for the iPhone walkthrough: node seed.mjs <streak|stuck96> <app checkout> <storage dir> <out dir>
// Same learner as walk.mjs on Android. AsyncStorage on iOS keeps everything in one manifest.json.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [kind, src, storage, out] = process.argv.slice(2);
const lessons = JSON.parse(readFileSync(join(src, 'src/data/kreoleLessons.json'), 'utf8'));
const now = Date.now();
const iso = (days) => new Date(now + days * 86400000).toISOString();

function oldStreakState(n, quality, dueNow) {
  let interval = 1, ease = 2.5;
  for (let r = 1; r <= n; r++) {
    interval = r === 1 ? 1 : r === 2 ? 3 : Math.round(interval * ease);
    ease = Math.max(1.3, ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
  }
  return { repetitions: n, interval, easeFactor: ease, nextReviewAt: dueNow ? iso(-0.05) : iso(interval), lapses: 0 };
}

let records, queue;
if (kind === 'streak') {
  const lesson = lessons.find((l) => l.id === 'kreole_u01_l01');
  const daily = lessons.find((l) => l.id === 'kreole_u01_l02').activities.find((a) => a.type === 'multiple_choice');
  const words = {};
  for (const a of [...lesson.activities, daily]) if (a.rowId) words[`kreole:${a.rowId}`] = { seen: 20, correct: 20, wrong: 0, status: 'mastered' };
  const state = Object.fromEntries(lesson.activities.map((a) => [a.cardId, oldStreakState(20, 4)]));
  state[daily.cardId] = oldStreakState(16, 5, true);
  records = { lf_review_state: state, lf_word_progress: words };
  queue = [daily];
} else {
  const LATE = new Set(['kreole:u10_w0006:mc:step16', 'kreole:u07_w0006:mc:step16']);
  const never = new Set(['u10_w0006', 'u07_w0006']);
  const cards = lessons.flatMap((l) => l.activities).filter((a) => !LATE.has(a.cardId));
  const rows = [...new Set(lessons.flatMap((l) => l.words || []).map((w) => w.rowId || w.id))];
  const quiz = cards.filter((a) => ['multiple_choice', 'typing', 'sentence_build', 'listening_target_choice'].includes(a.type));
  const taken = new Set();
  const take = (count, unit) => {
    const picked = [];
    for (const a of quiz) {
      if (picked.length === count) break;
      if (taken.has(a.rowId) || never.has(a.rowId) || !unit.test(a.rowId)) continue;
      taken.add(a.rowId);
      picked.push(a);
    }
    return picked;
  };
  const almost = take(5, /^u(10|11)_/), missed = take(3, /^u02_/), oldest = take(14, /^u0[345]_/);
  const state = {};
  for (const a of cards) state[a.cardId] = { repetitions: 5, interval: 200, easeFactor: 2.5, nextReviewAt: iso(150), lapses: 0 };
  oldest.forEach((a, i) => { state[a.cardId] = { repetitions: 3, interval: 8, easeFactor: 2.5, nextReviewAt: iso(-40 + i), lapses: 0 }; });
  missed.forEach((a, i) => { state[a.cardId] = { repetitions: 0, interval: 1, easeFactor: 2.2, nextReviewAt: iso(-3 + i / 10), lapses: 1 }; });
  almost.forEach((a, i) => { state[a.cardId] = { repetitions: 1, interval: 1, easeFactor: 2.5, nextReviewAt: iso(-1 + i / 10), lapses: 0 }; });
  const words = {};
  for (const r of rows) if (!never.has(r)) words[`kreole:${r}`] = { seen: 6, correct: 6, wrong: 0, status: 'mastered' };
  for (const a of almost) words[`kreole:${a.rowId}`] = { seen: 3, correct: 3, wrong: 0, status: 'strong' };
  records = { lf_review_state: state, lf_word_progress: words, lf_lesson_progress: Object.fromEntries(lessons.map((l, i) => [`kreole:${l.id}`, { completed: true, completedAt: iso(-60 + i / 2) }])) };
  queue = [...missed, ...almost, ...lessons.flatMap((l) => l.activities).filter((a) => LATE.has(a.cardId)), ...oldest.slice(0, 5)];
}
const manifest = { lf_default_language: 'kreole', lf_has_selected_language: 'true', ...Object.fromEntries(Object.entries(records).map(([k, v]) => [k, JSON.stringify(v)])) };
mkdirSync(storage, { recursive: true });
writeFileSync(join(storage, 'manifest.json'), JSON.stringify(manifest));
writeFileSync(join(out, 'queue.json'), JSON.stringify(queue));
console.log(`seeded ${kind}: ${Object.keys(manifest).join(', ')}; ${queue.length} cards due`);
