#!/usr/bin/env node
// One-off walkthrough of the three 1.0.5 fixes (PRs 548, 549, 555) on an attached emulator.
// Usage: LFV_APK=<apk> LFV_ATTACH=1 LFV_EMU_PORT=5554 WALK_SRC=<app checkout> node walk.mjs <scenario>
// Set WALK_CONTROL=1 on a build from before the fixes: the scenario then expects the old failure.

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SRC = resolve(process.env.WALK_SRC || '.');
const OUT = resolve(process.env.LFV_EVIDENCE || 'walk-evidence');
const CONTROL = process.env.WALK_CONTROL === '1';
const SERIAL = `emulator-${process.env.LFV_EMU_PORT || 5554}`;
const LFV = join(SRC, '.agents/skills/verify-app/scripts/lfv.mjs');
const { anrDialog, anrOwner } = await import(join(SRC, '.agents/skills/verify-app/scripts/ui-nodes.mjs'));
const APP = 'com.louisianalanguages.app';
const CATALOG = Object.fromEntries(
  ['cajun', 'kreole'].map((l) => [l, JSON.parse(readFileSync(join(SRC, `src/data/${l}Lessons.json`), 'utf8'))])
);
mkdirSync(OUT, { recursive: true });

const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
class Failed extends Error {}

function check(name, pass, detail = '') {
  results.push({ name, pass: Boolean(pass), detail: String(detail) });
  log(pass ? 'PASS' : 'FAIL', name, detail);
  return Boolean(pass);
}

const adb = (args, opts = {}) => execFileSync('adb', ['-s', SERIAL, ...args], { encoding: 'utf8', timeout: 60000, maxBuffer: 256 << 20, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
const shell = (cmd) => adb(['shell', cmd]).trim();
const tryShell = (cmd) => { try { return shell(cmd); } catch { return null; } };
const lfv = (...args) => {
  const r = spawnSync(process.execPath, [LFV, ...args], { env: { ...process.env, LFV_EVIDENCE: OUT }, stdio: 'inherit' });
  if (r.status !== 0) throw new Failed(`lfv ${args.join(' ')} exited ${r.status}`);
};

// ---- screen -------------------------------------------------------------

const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');

function dumpOnce() {
  try {
    const out = adb(['exec-out', 'uiautomator', 'dump', '/dev/tty'], { timeout: 15000 });
    if (!out.includes('<hierarchy')) return null;
    const nodes = [];
    for (const m of out.matchAll(/<node ([^>]*?)\/?>/g)) {
      const a = Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(([, k, v]) => [k, unescape(v)]));
      const b = a.bounds?.match(/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/);
      if (!b) continue;
      const [x1, y1, x2, y2] = b.slice(1).map(Number);
      if (x2 <= x1 || y2 <= y1) continue;
      nodes.push({ id: a['resource-id'] || '', text: a.text || '', desc: a['content-desc'] || '', cls: a.class || '', clickable: a.clickable === 'true', enabled: a.enabled === 'true', x1, y1, x2, y2 });
    }
    return nodes;
  } catch {
    return null;
  }
}

async function screen() {
  for (let i = 0; i < 12; i++) {
    const nodes = dumpOnce();
    if (!nodes) { await sleep(400); continue; }
    const dialog = anrDialog(nodes);
    if (dialog) {
      if (anrOwner({ title: dialog.title, anrProcess: null }, { appId: APP, appLabel: 'Louisiana Languages' }) === 'ours') throw new Failed(`the app froze: ${dialog.title}`);
      log('dismissed a system dialog about another app:', dialog.title);
      tapNode(dialog.wait);
      await sleep(500);
      continue;
    }
    return nodes;
  }
  throw new Failed('could not read the screen');
}

const mid = (n) => [(n.x1 + n.x2) >> 1, (n.y1 + n.y2) >> 1];
const tapNode = (n) => { const [x, y] = mid(n); shell(`input tap ${x} ${y}`); };
const byId = (id) => (n) => n.id === id;
const byText = (t) => (n) => n.text === t;
const byDesc = (d) => (n) => n.desc === d;
const label = (t) => (n) => n.desc === t || n.text === t;
// The gesture bar takes the last strip of the screen.
const tappable = (n) => mid(n)[1] < 2270;
const swipe = (dir, px = 800) => shell(dir === 'up' ? `input swipe 1040 1700 1040 ${1700 - px} 350` : `input swipe 1040 ${1700 - px} 1040 1700 350`);

async function find(pred, { timeout = 15000, what = pred.toString(), pick } = {}) {
  const end = Date.now() + timeout;
  let nodes = [];
  do {
    nodes = await screen();
    const hits = nodes.filter(pred);
    if (hits.length) return pick ? pick(hits) : hits[0];
    await sleep(250);
  } while (Date.now() < end);
  throw new Failed(`not on screen after ${timeout / 1000}s: ${what}. Seen: ${seen(nodes)}`);
}
const seen = (nodes) => nodes.map((n) => n.text || n.desc).filter(Boolean).slice(0, 40).join(' | ');

// Finds a control, scrolling down for it as a learner would, and taps it.
async function tap(pred, what, { pick, scrolls = 6 } = {}) {
  for (let i = 0; i <= scrolls; i++) {
    const hits = (await screen()).filter((n) => pred(n) && tappable(n));
    if (hits.length) {
      const node = pick ? pick(hits) : hits.find((n) => n.clickable) || hits[0];
      tapNode(node);
      return node;
    }
    if (i > 0) swipe(i < 3 ? 'up' : 'down', 600);
    await sleep(500);
  }
  throw new Failed(`could not tap ${what}. Seen: ${seen(await screen())}`);
}

const shot = (name) => {
  writeFileSync(join(OUT, `${name}.png`), adb(['exec-out', 'screencap', '-p'], { encoding: 'buffer' }));
  log('shot', name);
};

let rec = null;
function recStart(name) {
  tryShell('rm -f /sdcard/walk.mp4');
  rec = { name, child: spawn('adb', ['-s', SERIAL, 'shell', 'screenrecord', '--size', '540x1200', '--bit-rate', '1500000', '/sdcard/walk.mp4'], { stdio: 'ignore' }) };
}
async function recStop() {
  if (!rec) return;
  const { name } = rec;
  rec = null;
  tryShell('pkill -INT screenrecord');
  await sleep(2000);
  try { adb(['pull', '/sdcard/walk.mp4', join(OUT, `${name}.mp4`)]); } catch (e) { log('no video:', e.message); }
}

// ---- saved progress -----------------------------------------------------

const DB = `/data/data/${APP}/databases/RKStorage`;
const LOCAL = join(process.env.RUNNER_TEMP || '/tmp', 'RKStorage');

function pullDb() {
  for (const ext of ['', '-wal', '-shm', '-journal']) {
    rmSync(LOCAL + ext, { force: true });
    try { adb(['pull', DB + ext, LOCAL + ext]); } catch { /* most of these files do not exist */ }
  }
  if (!existsSync(LOCAL)) throw new Failed('no saved progress file on the device');
  return new DatabaseSync(LOCAL);
}
function readStore() {
  const db = pullDb();
  const rows = db.prepare('select key, value from catalystLocalStorage').all();
  db.close();
  return Object.fromEntries(rows.map(({ key, value }) => {
    try { return [key, JSON.parse(value)]; } catch { return [key, value]; }
  }));
}
function seed(records, sql = null) {
  shell(`am force-stop ${APP}`);
  const db = pullDb();
  const put = db.prepare('insert or replace into catalystLocalStorage (key, value) values (?, ?)');
  for (const [key, value] of Object.entries(records)) put.run(key, JSON.stringify(value));
  if (sql) db.exec(sql);
  db.exec('pragma wal_checkpoint(truncate)');
  db.exec('pragma journal_mode=delete');
  db.close();
  const owner = shell(`stat -c %U:%G ${DB}`);
  adb(['push', LOCAL, '/data/local/tmp/RKStorage']);
  shell(`rm -f ${DB}-wal ${DB}-shm ${DB}-journal; cat /data/local/tmp/RKStorage > ${DB}; chown ${owner} ${DB}; restorecon ${DB}; rm /data/local/tmp/RKStorage`);
  log('seeded', Object.keys(records).join(', '), sql || '');
}

const deviceNow = () => new Date(Number(shell('date +%s')) * 1000);
function moveClock(days) {
  const to = new Date(deviceNow().getTime() + days * 86400000);
  const p = (n) => String(n).padStart(2, '0');
  shell('settings put global auto_time 0');
  shell(`date -u ${p(to.getUTCMonth() + 1)}${p(to.getUTCDate())}${p(to.getUTCHours())}${p(to.getUTCMinutes())}${to.getUTCFullYear()}.${p(to.getUTCSeconds())}`);
  log(`phone clock moved ${days} days, now ${deviceNow().toISOString()}`);
}

// The review state after `n` right answers in a row, as 1.0.4 saved it (no limit on the gap).
function oldStreakState(n, quality, dueNow) {
  let interval = 1, ease = 2.5;
  for (let r = 1; r <= n; r++) {
    interval = r === 1 ? 1 : r === 2 ? 3 : Math.round(interval * ease);
    ease = Math.max(1.3, ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
  }
  const next = new Date(deviceNow().getTime() + interval * 86400000);
  return { repetitions: n, interval, easeFactor: ease, nextReviewAt: (dueNow || Number.isNaN(next.getTime()) ? new Date(deviceNow().getTime() - 3600000) : next).toISOString(), lapses: 0 };
}

// ---- learner moves ------------------------------------------------------

const lessonOf = (language, id) => CATALOG[language].find((l) => l.id === id);
// What a learner can type on a plain keyboard.
const plain = (s) => String(s).replace(/œ/g, 'oe').replace(/Œ/g, 'OE').replace(/æ/g, 'ae').replace(/Æ/g, 'AE').replace(/[’‘`´]/g, "'").replace(/…/g, '...').normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const typeText = (s) => shell(`input text '${s.replace(/'/g, "'\\''").replace(/ /g, '%s')}'`);

// The device daemon can still be starting when the emulator says it is ready.
async function becomeRoot() {
  for (let i = 0; i < 10; i++) {
    try { adb(['root']); adb(['wait-for-device']); await sleep(2000); if (shell('id -u') === '0') return; } catch (e) { log(e.message.split('\n')[1] || e.message); }
    await sleep(3000);
  }
  throw new Failed('no root on the emulator');
}
async function start(languageName) {
  await becomeRoot();
  shell('svc power stayon true');
  // The emulator's launcher can freeze, and its dialog then swallows taps. A freeze of our own app
  // is still caught from the phone log at the end.
  shell('settings put global hide_error_dialogs 1');
  tryShell('logcat -G 16M');
  lfv('up');
  await tap((n) => n.desc.includes(languageName) || n.text === languageName, languageName);
  await find(byId('home-scroll'), { timeout: 30000, what: 'Home' });
}
const openApp = () => lfv('open');
const stats = async () => (await find((n) => n.id === 'home-stats' && n.text, { what: 'the stats line' })).text;

async function openLesson(language, lessonId, lesson = lessonOf(language, lessonId)) {
  const title = lesson.lessonTitle || lesson.title;
  const toggle = byId(`unit-toggle-${lesson.unit}`);
  const top = (await find(byId('home-scroll'))).y1;
  const row = (n) => n.desc === title && n.y1 >= top;
  await reach((n) => toggle(n), `Unit ${lesson.unit}`);
  const nodes = await screen();
  const t = nodes.find(toggle);
  // Another open Unit can show a row with the same title above this one.
  const open = nodes.some((n) => n.text === '-' && n.y1 >= t.y1 && n.y2 <= t.y2);
  if (!open) { await tap(toggle, 'the Unit'); await sleep(900); }
  await reach(row, title);
  await tap(row, title);
  await find((n) => /^\d+ \/ \d+$/.test(n.text), { what: 'the Lesson' });
}
async function reach(pred, what) {
  for (let i = 0; i < 25; i++) {
    const hit = (await screen()).find((n) => pred(n) && tappable(n) && n.y2 - n.y1 > 40);
    if (hit) return hit;
    swipe('up', 700);
    await sleep(400);
  }
  throw new Failed(`could not scroll to ${what}`);
}

async function hideKeyboard() {
  shell('input keyevent KEYCODE_ENTER');
  await sleep(500);
}
async function typeAnswer(text) {
  const field = await reach((n) => n.cls === 'android.widget.EditText', 'the answer field');
  tapNode(field);
  await sleep(700);
  if (field.text && field.text !== 'Type your answer') {
    shell('input keyevent KEYCODE_MOVE_END');
    shell(`input keyevent ${Array(field.text.length + 2).fill('KEYCODE_DEL').join(' ')}`);
  }
  typeText(text);
  await sleep(400);
  const typed = (await find((n) => n.cls === 'android.widget.EditText')).text;
  await hideKeyboard();
  return typed;
}
const checkBtn = () => tap(byDesc('Check answer'), 'Check');
const correct = () => find(byText('Correct!'), { timeout: 8000, what: 'Correct!' });

// Gives the right answer to one Activity, up to the green Correct! panel.
async function answer(a) {
  if (a.type === 'multiple_choice' || a.type === 'listening_target_choice') {
    await tap((n) => n.desc === a.answer && n.clickable, `the choice ${a.answer}`);
    await checkBtn();
  } else if (a.type === 'typing') {
    await typeAnswer(plain(a.answer));
    await checkBtn();
  } else if (a.type === 'sentence_build') {
    for (const word of a.answerTokens) {
      await tap((n) => label(word)(n), `the word ${word}`, { pick: (hits) => hits.reduce((x, y) => (y.y1 >= x.y1 ? y : x)) });
      await sleep(150);
    }
    await checkBtn();
  } else if (a.type === 'match_pairs') {
    const used = {};
    for (const { left, right } of a.pairs) {
      for (const [value, side] of [[left, 0], [right, 1]]) {
        const k = `${side}:${value}`;
        const nth = (used[k] = (used[k] ?? -1) + 1);
        await tap((n) => n.desc === value && (mid(n)[0] < 540 ? 0 : 1) === side, `the pair item ${value}`, { pick: (hits) => hits.sort((x, y) => x.y1 - y.y1)[Math.min(nth, hits.length - 1)] });
      }
    }
  } else if (a.type === 'select_multiple') {
    for (const opt of a.answers) await tap(byDesc(opt), `the option ${opt}`);
    await checkBtn();
  } else {
    throw new Failed(`no recipe for ${a.type}`);
  }
  await correct();
}
const next = () => tap(label('Next Question'), 'Next Question');

// Plays a Lesson from the Activity on screen to the last one. `on` runs instead of, or after, a step.
async function playLesson(lesson, { from = 0, to = lesson.activities.length, instead = {}, after = {} } = {}) {
  const total = lesson.activities.length;
  for (let i = from; i < to; i++) {
    const a = lesson.activities[i];
    await find(byText(`${i + 1} / ${total}`), { what: `question ${i + 1} of ${total}` });
    if (instead[i]) await instead[i](a);
    else if (a.type === 'intro_card') { await tap(label('Continue'), 'Continue'); }
    else await answer(a);
    if (after[i]) await after[i](a);
    if (a.type !== 'intro_card') await next();
  }
  if (to === total) await find((n) => n.id === 'lesson-complete-scroll' || n.text.startsWith('Session Complete'), { what: 'the Lesson complete screen' });
}
async function skipQuestion() {
  await tap(label('Skip'), 'Skip');
  await find(byText('Skipped'));
  await tap(label('Continue'), 'Continue');
}
// A system dialog about another app can swallow the Back key, so press it again if needed.
async function leaveLesson() {
  for (let t = 0; t < 3; t++) {
    shell('input keyevent KEYCODE_BACK');
    if (await appears(byId('home-scroll'), 6000)) break;
  }
  await find(byId('home-scroll'));
}
async function home() {
  await tap((n) => n.id === 'lesson-complete-home' || label('Back to Home')(n), 'Back to Home');
  await find(byId('home-scroll'), { what: 'Home' });
}
const lessonSaved = (store, language, id) => store.lf_lesson_progress?.[`${language}:${id}`]?.completed === true;

// ---- scenarios ----------------------------------------------------------

const scenarios = {
  // Mistake Review from Home. Nothing seeded.
  async mistakes() {
    await start('Louisiana French');
    const lesson = lessonOf('cajun', 'cajun_u01_l01');
    await tap(byId('home-plan-cta'), 'Start your new lesson');
    await playLesson(lesson, { to: 1 });
    await skipQuestion();
    await find(byText('3 / 15'));
    await leaveLesson();
    openApp();
    await tap(byDesc('Mistakes, 1 pending'), 'Mistakes');
    await find(byId('mistake-review-screen'));
    shot('1-mistake-review-opens');
    await answer(lesson.activities[1]);
    await next();
    await find(byDesc('Mistakes, none pending'), { what: 'an empty Mistakes badge' });
    check('Mistake Review opens from Home and the answer clears it', true, lesson.activities[1].english);
    openApp();
    await find(byDesc('Mistakes, none pending'), { what: 'an empty Mistakes badge after a restart' });
    shot('2-cleared-after-restart');
    check('it stays cleared after a restart', true);
  },

  // Free Speech Practice: one take, recorded, played and accepted. The emulator has no microphone sound.
  async speech() {
    await start('Louisiana French');
    await tap(byId('home-language-flag'), 'the flag');
    await find(byText('Kouri-Vini'));
    await sleep(800);
    await tap(byId('home-hub-control'), 'Hub');
    await find(byId('speech-practice-record'), { what: 'Speech Practice' });
    shot('1-speech-practice-opens');
    check('Speech Practice opens', true);
    await tap(byId('speech-practice-record'), 'Record');
    if (await appears((n) => /permission_allow/.test(n.id), 8000)) await tap((n) => /permission_allow_(foreground_only|one_time)_button/.test(n.id), 'the microphone permission');
    await find(byId('speech-practice-stop'), { what: 'Stop recording' });
    await sleep(2000);
    shot('2-recording');
    await tap(byId('speech-practice-stop'), 'Stop recording');
    await tap(label('Play my recording'), 'Play my recording');
    await sleep(1500);
    await tap(byId('speech-practice-sounds-good'), 'Sounds good');
    await find((n) => n.text.includes('Phrase 2/'), { what: 'the next phrase' });
    shot('3-next-phrase');
    check('one take is recorded, played and accepted', true);
    await tap(byId('advanced-home-button'), 'Home');
    await find(byId('home-scroll'));
  },

  // PR 557, reads fail. A saved value too big for Android to hand back makes that one read fail.
  async unreadable() {
    await start('Kouri-Vini');
    const lesson = lessonOf('kreole', 'kreole_u01_l01');
    await tap(byId('home-plan-cta'), 'Start your new lesson');
    await playLesson(lesson);
    await home();
    shell(`am force-stop ${APP}`);
    const before = readStore();
    const tooBig = 'x'.repeat(3 << 20);
    seed({ lf_has_selected_language: tooBig });
    shell(`am start -W -n ${APP}/.MainActivity`);
    const opened = await appears(byId('language-select-scroll'), 40000);
    shot('1-opened-with-an-unreadable-language');
    if (CONTROL) {
      check('control: the old build stays on the loading screen', !opened && (await screen()).some((n) => n.text === 'Louisiana Languages'), seen(await screen()));
      throw new Done();
    }
    if (!check('the app opens and asks for the Language', opened, seen(await screen()))) return;
    await tap((n) => n.desc.includes('Kouri-Vini'), 'Kouri-Vini');
    const line = await appears((n) => n.id === 'home-current-unit-continue', 20000);
    shot('2-home-after-picking-again');
    check('picking a Language opens Home with the saved progress', line, seen(await screen()));

    seed({ lf_review_state: tooBig });
    shell(`am start -W -n ${APP}/.MainActivity`);
    const homeOpened = await appears(byId('home-language-flag'), 40000);
    await sleep(3000);
    shot('3-home-with-an-unreadable-review');
    check('the app still opens when the review dates cannot be read', homeOpened, seen(await screen()));

    seed({ lf_review_state: before.lf_review_state });
    openApp();
    await find((n) => n.id === 'home-current-unit-continue');
    const after = readStore();
    const same = ['lf_lesson_progress', 'lf_word_progress', 'lf_review_state', 'lf_profile_kreole'].filter((k) => JSON.stringify(before[k]) === JSON.stringify(after[k]));
    shot('4-progress-is-back');
    check('the saved progress is all there afterwards', same.length === 4, `unchanged: ${same.join(', ')}`);
  },

  // PR 557, writes fail as they do on a full phone: the saved-progress table refuses every write.
  // Filling the emulator's own storage broke Android itself, so the refusal is made here instead.
  async writesFail() {
    await start('Kouri-Vini');
    seed({}, "create trigger full before insert on catalystLocalStorage begin select raise(abort, 'database or disk is full'); end");
    shell(`am start -W -n ${APP}/.MainActivity`);
    const opened = await appears(byId('home-plan-cta'), 40000);
    if (!CONTROL) check('the app opens when nothing can be saved', opened);
    if (opened) await tap(byId('home-plan-cta'), 'Start your new lesson');
    const lesson = opened && await appears(byText('1 / 15'), 15000);
    shot('1-when-nothing-can-be-saved');
    const nodes = seen(await screen());
    if (CONTROL) { check('control: the old build never shows the Lesson', !lesson, `Home opened: ${opened}. On screen: ${nodes || 'an empty page'}`); throw new Done(); }
    check('the Lesson opens when nothing can be saved', lesson, nodes);
    seed({}, 'drop trigger full');
    openApp();
    await tap(byId('home-plan-cta'), 'Start your new lesson');
    await tap(label('Continue'), 'Continue');
    await find(byText('2 / 15'));
    shot('2-lesson-goes-on-when-saving-works-again');
    check('the Lesson goes on once saving works again', true);
  },

  // Real progress made in the 1.0.4 code, then the new build installed over it.
  async upgrade() {
    const old = JSON.parse(readFileSync(join(process.env.WALK_OLD_SRC, 'src/data/kreoleLessons.json'), 'utf8'));
    const [done, half] = ['kreole_u01_l01', 'kreole_u05_l02'].map((id) => old.find((l) => l.id === id));
    await becomeRoot();
    shell('svc power stayon true');
    shell('settings put global hide_error_dialogs 1');
    for (const k of ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale']) shell(`settings put global ${k} 0`);
    try { adb(['uninstall', APP]); } catch { /* not installed yet */ }
    adb(['install', process.env.WALK_OLD_APK], { timeout: 180000 });
    shell(`am start -W -n ${APP}/.MainActivity`);
    await find(byId('language-select-scroll'), { timeout: 90000, what: 'the Language choice in 1.0.4' });
    await tap((n) => n.desc.includes('Kouri-Vini') || n.text === 'Kouri-Vini', 'Kouri-Vini');
    await find(byId('home-scroll'), { timeout: 30000 });
    await tap(byId('home-plan-cta'), 'Start your new lesson');
    await playLesson(done);
    await home();
    // Card 11 had an id shared by two Lessons in 1.0.4; the new version gives it its own.
    await openLesson('kreole', half.id, half);
    await playLesson(half, { to: 10 });
    await find(byText('11 / 15'));
    await skipQuestion();
    await find(byText('12 / 15'));
    await leaveLesson();
    await sleep(1000);
    shot('1-home-in-1.0.4');
    shell(`am force-stop ${APP}`);
    const before = readStore();
    const oldId = half.activities[10].cardId, newId = `${oldId}::${half.id}`;
    check('1.0.4 saved the skipped card under its old id', Boolean(before.lf_pending_mistakes?.kreole?.[oldId] && before.lf_review_state?.[oldId]), oldId);
    adb(['install', '-r', process.env.LFV_APK], { timeout: 180000 });
    log('installed the new build over 1.0.4');
    openApp();
    const line = await appears(byText('Kouri-Vini')) && await appears(byId('home-scroll'));
    shot('2-home-after-the-update');
    check('after the update the app opens on Home in the same Language', line);
    const after = readStore();
    const others = Object.keys(before.lf_review_state).filter((id) => id !== oldId);
    check('nothing saved is lost', JSON.stringify(before.lf_word_progress) === JSON.stringify(after.lf_word_progress)
      && JSON.stringify(before.lf_lesson_progress) === JSON.stringify(after.lf_lesson_progress)
      && JSON.stringify(before.lf_profile_kreole) === JSON.stringify(after.lf_profile_kreole)
      && others.every((id) => JSON.stringify(before.lf_review_state[id]) === JSON.stringify(after.lf_review_state[id])), `${others.length + 1} cards, ${Object.keys(after.lf_word_progress).length} words`);
    check('the skipped card moved to its new id', Boolean(after.lf_pending_mistakes?.kreole?.[newId] && after.lf_review_state[newId] && !after.lf_review_state[oldId]), newId);
    await tap(byDesc('Mistakes, 1 pending'), 'Mistakes');
    await find(byId('mistake-review-screen'));
    shot('3-the-old-mistake-in-the-new-version');
    await answer(half.activities[10]);
    await next();
    await find(byDesc('Mistakes, none pending'), { what: 'an empty Mistakes badge' });
    check('the mistake made in 1.0.4 can be fixed in the new version', true);
    await openLesson('kreole', half.id);
    await playLesson(lessonOf('kreole', half.id));
    await home();
    openApp();
    check('a half-done Lesson can be finished after the update', lessonSaved(readStore(), 'kreole', half.id));
    shot('4-home-at-the-end');
  },

  // PR 548. Fresh install, nothing seeded.
  async maer() {
    await start('Kouri-Vini');
    const lesson = lessonOf('kreole', 'kreole_u10_l04');
    await openLesson('kreole', lesson.id);
    const i = lesson.activities.findIndex((a) => a.cardId === 'kreole:u10_w0011:typing:step06');
    const typeMom = async () => {
      recStart('maer-video');
      const first = await typeAnswer('mar');
      await checkBtn();
      const nodes = await waitVerdict();
      check('"mar" is still wrong', nodes === 'Not quite', `typed "${first}", the app said "${nodes}"`);
      shot('1-mar-is-wrong');
      await tap(label('Try again'), 'Try again');
      await sleep(500);
      const second = await typeAnswer('maer');
      shot('2-maer-typed');
      await checkBtn();
      const verdict = await waitVerdict();
      shot('3-maer-verdict');
      await recStop();
      if (CONTROL) {
        check('control: the old build refuses "maer"', verdict !== 'Correct!', `typed "${second}", the app said "${verdict}"`);
        throw new Done();
      }
      if (!check('"maer" counts as right', verdict === 'Correct!', `typed "${second}", the app said "${verdict}"`)) throw new Failed('maer refused');
    };
    await playLesson(lesson, { instead: { [i]: typeMom } });
    shot('4-lesson-complete');
    check('the Lesson finishes', true, '15 of 15');
    await home();
    openApp();
    await find(byId('home-scroll'));
    const store = readStore();
    const mom = store.lf_word_progress?.['kreole:u10_w0011'];
    check('progress is saved after a restart', lessonSaved(store, 'kreole', lesson.id) && mom?.correct === 1 && mom?.wrong === 0, `lesson done, mom ${JSON.stringify(mom)}`);
    await reach(byId('unit-toggle-u10'), 'Unit 10');
    shot('5-home-after-restart');
  },

  // PR 549, first half. Fresh install, nothing seeded.
  async review10() {
    await start('Kouri-Vini');
    await playReview('kreole', 'kreole_u10_review', 'unit10');
    openApp();
    await tap(byId('home-dictionary-control'), 'Dictionary');
    await find(byId('dictionary-screen'));
    await tap((n) => n.cls === 'android.widget.EditText', 'the search box');
    typeText('dog');
    await hideKeyboard();
    await find((n) => n.id === 'dictionary-word-u10_w0006', { what: 'dog in the Dictionary' });
    shot('unit10-dog-in-dictionary-after-restart');
    const dog = readStore().lf_word_progress?.['kreole:u10_w0006'];
    check('the answer for "dog" is saved after a restart', dog?.correct === 1, JSON.stringify(dog));
  },

  // PR 549, the other six unit Reviews that got a new last question. Nothing seeded.
  async otherReviews1() {
    await start('Kouri-Vini');
    await playReview('kreole', 'kreole_u07_review', 'kouri-vini-unit7');
    await tap(byId('home-language-flag'), 'the flag');
    await find(byText('Louisiana French'));
    await sleep(800);
    await playReview('cajun', 'cajun_u02_review', 'louisiana-french-unit2');
  },
  otherReviews2: () => frenchReviews('03', '04'),
  otherReviews3: () => frenchReviews('05', '07'),

  // PR 549, second half. Seeded: a learner who finished every Kouri-Vini Lesson and sits at 96%.
  async stuckAt96() {
    await start('Kouri-Vini');
    const plan = seed96();
    openApp();
    const before = await stats();
    shot('1-home-stuck-at-96');
    check('the seeded learner starts at 96%', before.includes('96% mastered'), before);
    let queue = expectedQueue(readStore());
    const names = (q) => q.map((a) => `${a.english || 'match'} (${a.cardId.split(':').slice(1).join(':')})`).join(', ');
    log('expected order:', names(queue));
    check('the seed gives missed, then unmastered, then never-asked, then the rest', sameCards(queue, plan.expected), names(queue));

    if (CONTROL) {
      await tap(byId('home-review-control'), 'Review');
      const shown = [];
      await find(byId('daily-review-screen'));
      for (let i = 0; i < 6; i++) {
        const a = await whichCard(i, 15);
        shown.push(a);
        shot(`2-old-build-card-${i + 1}`);
        await answer(a);
        await next();
      }
      const stuck = shown.slice(3).filter((a) => plan.unmastered.has(a.rowId));
      check('control: the old build shows no unfinished word after the missed ones', stuck.length === 0, names(shown));
      throw new Done();
    }

    let day = 0;
    for (const [session, wait] of [0, 2, 4, 9].entries()) {
      if (wait) { moveClock(wait); day += wait; openApp(); queue = expectedQueue(readStore()); }
      log(`day ${day}: ${queue.length} cards:`, names(queue));
      const badge = await find((n) => n.desc.startsWith('Review'), { what: 'Review' });
      check(`day ${day}: Home shows the number of cards due`, badge.desc === `Review, ${queue.length} due`, badge.desc);
      if (session === 0) recStart('daily-review-video');
      await tap(byId('home-review-control'), 'Review');
      await find(byId('daily-review-screen'));
      const order = [];
      for (const [i, a] of queue.entries()) {
        await matchesCard(a, i, queue.length);
        order.push(a);
        if (session === 0) shot(`2-day0-card-${String(i + 1).padStart(2, '0')}-${i < 3 ? 'missed' : i < 8 ? 'not-mastered' : i < 10 ? 'never-asked' : 'rest'}`);
        await answer(a);
        await next();
      }
      check(`day ${day}: all ${queue.length} cards came in the expected order`, order.length === queue.length, names(order));
      await find(byId('lesson-complete-scroll'), { what: 'the end of Daily Review' });
      if (session === 0) await recStop();
      shot(`3-day${day}-review-complete`);
      await home();
      openApp();
      const s = await stats();
      shot(`4-day${day}-home-after-restart`);
      log(`day ${day}: ${s}`);
      if (session === 0) check('mastery goes up after one Daily Review', Number(s.match(/(\d+)% mastered/)?.[1]) > 96, s);
      if (session === 3) check('the learner reaches 100%', s.includes('100% mastered'), s);
    }
  },

  // PR 555, no seed: the same first two questions answered right again and again.
  async streakTapped() {
    await start('Kouri-Vini');
    const lesson = lessonOf('kreole', 'kreole_u01_l01');
    const total = lesson.activities.length;
    const [intro, question] = lesson.activities;
    const goal = 24;
    for (let n = 1; n <= goal; n++) {
      await tap(byId('home-plan-cta'), 'Start your new lesson');
      await find(byText(`1 / ${total}`));
      if (n === 21) recStart('21st-right-answer-video');
      await tap(label('Continue'), 'Continue');
      const moved = await appears(byText(`2 / ${total}`));
      if (!moved) return stuck(n, `the New word card "${intro.answer}"`);
      await answer(question);
      if (n === 21 || n === goal) shot(`${n}-right-answers-in-a-row`);
      await next();
      if (!(await appears(byText(`3 / ${total}`)))) return stuck(n, `the question "${question.answer}"`);
      if (n === 21) { shot('21-moved-on-to-question-3'); await recStop(); }
      await leaveLesson();
      log(`right answer ${n} of ${goal} accepted`);
    }
    if (CONTROL) check('control: the old build breaks on the 21st right answer', false, `it accepted ${goal}`);
    check(`${goal} right answers in a row all move on`, true, 'every one tapped, nothing seeded');
    openApp();
    const card = readStore().lf_review_state[question.cardId];
    check('the streak is saved and the app opens again', card.repetitions === goal && card.interval === 36500, JSON.stringify(card));
    shot('home-after-restart');

    async function stuck(n, where) {
      shot(`stuck-at-right-answer-${n}`);
      await recStop();
      if (CONTROL) check('control: the old build breaks on the 21st right answer', n === 21, `stuck on ${where} at right answer ${n}`);
      else check('24 right answers in a row all move on', false, `stuck on ${where} at right answer ${n}`);
    }
  },

  // PR 555 for a learner who already has a long streak saved by 1.0.4. Seeded.
  async streakSaved() {
    await start('Kouri-Vini');
    const lesson = lessonOf('kreole', 'kreole_u01_l01');
    const total = lesson.activities.length;
    const daily = lessonOf('kreole', 'kreole_u01_l02').activities.find((a) => a.type === 'multiple_choice');
    const words = {};
    for (const a of [...lesson.activities, daily]) if (a.rowId) words[`kreole:${a.rowId}`] = { seen: 20, correct: 20, wrong: 0, status: 'mastered' };
    const state = Object.fromEntries(lesson.activities.map((a) => [a.cardId, oldStreakState(20, 4)]));
    state[daily.cardId] = oldStreakState(16, 5, true);
    log('seeded lesson card', JSON.stringify(state[lesson.activities[1].cardId]), 'daily card', JSON.stringify(state[daily.cardId]));
    seed({ lf_review_state: state, lf_word_progress: words });
    openApp();

    await tap(byId('home-review-control'), 'Review');
    await matchesCard(daily, 0, 1);
    await answer(daily);
    shot('1-daily-review-17th-right-answer');
    await next();
    const ended = await appears(byId('lesson-complete-scroll'));
    shot('2-daily-review-after-the-17th');
    if (CONTROL) {
      check('control: the old build breaks on the 17th in Daily Review', !ended, ended ? 'it moved on' : 'stuck on the answered card');
      throw new Done();
    }
    check('the 17th right answer in Daily Review moves on', ended, 'Daily Review finished');
    await home();
    await tap(byId('home-plan-cta'), 'the Lesson');
    await playLesson(lesson);
    shot('3-lesson-complete-with-every-card-at-21');
    check('a whole Lesson finishes with every card at its 21st right answer', true, `${total} of ${total}`);
    await home();
    openApp();
    const store = readStore();
    const cards = [...lesson.activities, daily].map((a) => store.lf_review_state[a.cardId]);
    check('progress is saved and the app opens again', lessonSaved(store, 'kreole', lesson.id) && cards.every((c) => c.interval === 36500 && !Number.isNaN(Date.parse(c.nextReviewAt))), `next review dates ${[...new Set(cards.map((c) => c.nextReviewAt.slice(0, 4)))].join(', ')}`);
    shot('4-home-after-restart');
  }
};

class Done extends Error {}

async function appears(pred, timeout = 12000) {
  try { await find(pred, { timeout }); return true; } catch (e) { if (/froze|read the screen/.test(e.message)) throw e; return false; }
}
async function waitVerdict() {
  const n = await find((x) => ['Correct!', 'Not quite', 'Let’s move on'].includes(x.text), { timeout: 8000, what: 'a verdict' });
  return n.text;
}

async function frenchReviews(...units) {
  await start('Louisiana French');
  for (const u of units) await playReview('cajun', `cajun_u${u}_review`, `louisiana-french-unit${Number(u)}`);
}

async function playReview(language, id, name) {
  const lesson = lessonOf(language, id);
  const last = lesson.activities.length - 1;
  await openLesson(language, id);
  await playLesson(lesson, { after: { [last]: async (a) => {
    shot(`${name}-review-last-question`);
    check(`${name}: the Review ends on "${a.english}"`, last === 15, `${last + 1} of ${lesson.activities.length}, answer "${a.answer}" was right`);
  } } });
  shot(`${name}-review-complete`);
  await home();
  check(`${name}: the Review finishes and is saved`, lessonSaved(readStore(), language, id));
}

const LATE = new Set(['kreole:u10_w0006:mc:step16', 'kreole:u07_w0006:mc:step16']);
function seed96() {
  const lessons = CATALOG.kreole;
  const now = deviceNow().getTime();
  const iso = (days) => new Date(now + days * 86400000).toISOString();
  const cards = lessons.flatMap((l) => l.activities).filter((a) => !LATE.has(a.cardId));
  const rows = [...new Set(lessons.flatMap((l) => l.words || []).map((w) => w.rowId || w.id))];
  const never = new Set(['u10_w0006', 'u07_w0006']);
  const quiz = cards.filter((a) => ['multiple_choice', 'typing', 'sentence_build', 'listening_target_choice'].includes(a.type));
  const take = (count, unitOf, taken) => {
    const picked = [];
    for (const a of quiz) {
      if (picked.length === count) break;
      if (taken.has(a.rowId) || never.has(a.rowId) || !unitOf(a)) continue;
      taken.add(a.rowId);
      picked.push(a);
    }
    return picked;
  };
  const taken = new Set();
  const almost = take(5, (a) => /^u(10|11)_/.test(a.rowId), taken);
  const missed = take(3, (a) => /^u02_/.test(a.rowId), taken);
  const oldest = take(14, (a) => /^u0[345]_/.test(a.rowId), taken);
  const state = {};
  for (const a of cards) state[a.cardId] = { repetitions: 5, interval: 200, easeFactor: 2.5, nextReviewAt: iso(150), lapses: 0 };
  // The overdue Cards of mastered Words are the oldest, so the old build shows them first.
  oldest.forEach((a, i) => { state[a.cardId] = { repetitions: 3, interval: 8, easeFactor: 2.5, nextReviewAt: iso(-40 + i), lapses: 0 }; });
  missed.forEach((a, i) => { state[a.cardId] = { repetitions: 0, interval: 1, easeFactor: 2.2, nextReviewAt: iso(-3 + i / 10), lapses: 1 }; });
  almost.forEach((a, i) => { state[a.cardId] = { repetitions: 1, interval: 1, easeFactor: 2.5, nextReviewAt: iso(-1 + i / 10), lapses: 0 }; });
  const words = {};
  for (const r of rows) if (!never.has(r)) words[`kreole:${r}`] = { seen: 6, correct: 6, wrong: 0, status: 'mastered' };
  for (const a of almost) words[`kreole:${a.rowId}`] = { seen: 3, correct: 3, wrong: 0, status: 'strong' };
  const progress = Object.fromEntries(lessons.map((l, i) => [`kreole:${l.id}`, { completed: true, completedAt: iso(-60 + i / 2) }]));
  seed({ lf_review_state: state, lf_word_progress: words, lf_lesson_progress: progress });
  const lateCards = lessons.flatMap((l) => l.activities).filter((a) => LATE.has(a.cardId));
  return { expected: [...missed, ...almost, ...lateCards, ...oldest.slice(0, 5)], unmastered: new Set([...almost.map((a) => a.rowId), ...never]) };
}
const sameCards = (a, b) => CONTROL || (a.length === b.length && a.every((x, i) => x.cardId === b[i].cardId));

// The rule as CONTEXT.md states it, worked out here from the saved progress and not from the app's code.
function expectedQueue(store) {
  const now = deviceNow().getTime();
  const cards = CATALOG.kreole.flatMap((l) => l.activities.map((a) => ({ ...a, lessonId: l.id }))).filter((a) => a.type !== 'intro_card');
  const state = store.lf_review_state || {};
  const words = store.lf_word_progress || {};
  const mastered = (a) => { const w = words[`kreole:${a.rowId}`]; return Boolean(w && w.correct >= 4 && w.correct > w.wrong); };
  const due = cards.filter((a) => state[a.cardId] && Date.parse(state[a.cardId].nextReviewAt) <= now)
    .sort((a, b) => Date.parse(state[a.cardId].nextReviewAt) - Date.parse(state[b.cardId].nextReviewAt));
  const missed = due.filter((a) => state[a.cardId].lapses > 0).sort((a, b) => state[b.cardId].lapses - state[a.cardId].lapses);
  const unmastered = due.filter((a) => a.rowId && !mastered(a));
  const asked = new Set(cards.filter((a) => state[a.cardId]).map((a) => a.rowId));
  const never = cards.filter((a) => a.rowId && !asked.has(a.rowId) && !mastered(a) && store.lf_lesson_progress?.[`kreole:${a.lessonId}`]?.completed)
    .filter((a, i, all) => all.findIndex((b) => b.rowId === a.rowId) === i);
  return [...new Map([...missed, ...unmastered, ...never, ...due].map((a) => [a.cardId, a])).values()].slice(0, 15);
}

const promptOf = (a) => ({ multiple_choice: `Choose the match for '${a.english}'`, typing: `Type: '${a.english}'`, sentence_build: `Build: '${a.english}'` })[a.type] || a.prompt;
function fits(a, nodes) {
  if (nodes.find((n) => n.id === 'daily-review-prompt')?.text !== promptOf(a)) return false;
  if (a.options) {
    const shown = nodes.filter((n) => /^daily-review-choice-\d+$/.test(n.id)).map((n) => n.desc);
    return shown.length > 0 && shown.every((d) => a.options.includes(d)) && (shown.length === a.options.length || shown.length >= 3);
  }
  if (a.pairs) return a.pairs.every((p) => nodes.some((n) => n.desc === p.left));
  return true;
}
async function matchesCard(a, i, total) {
  await find(byText(`${i + 1} / ${total}`), { what: `card ${i + 1} of ${total}` });
  const nodes = await screen();
  if (!fits(a, nodes)) {
    shot(`wrong-card-${i + 1}`);
    check(`card ${i + 1} is the expected one`, false, `expected ${a.cardId}, seen: ${seen(nodes)}`);
    throw new Failed('Daily Review order differs');
  }
}
async function whichCard(i, total) {
  await find(byText(`${i + 1} / ${total}`), { what: `card ${i + 1} of ${total}` });
  const nodes = await screen();
  const hits = CATALOG.kreole.flatMap((l) => l.activities).filter((a) => a.type !== 'intro_card' && fits(a, nodes));
  if (!hits.length) throw new Failed(`no Catalog card fits the screen: ${seen(nodes)}`);
  return hits[0];
}

// ---- run ----------------------------------------------------------------

const name = process.argv[2];
if (!scenarios[name]) { console.error(`scenarios: ${Object.keys(scenarios).join(', ')}`); process.exit(2); }
const t0 = Date.now();
let error = null;
try {
  await scenarios[name]();
} catch (e) {
  if (!(e instanceof Done)) {
    error = e.message;
    log('STOPPED', e.stack);
    try { shot('stopped-here'); writeFileSync(join(OUT, 'stopped-here.txt'), (await screen()).map((n) => JSON.stringify(n)).join('\n')); } catch { /* the device is gone */ }
  }
}
await recStop();
try {
  const lines = adb(['logcat', '-d'], { timeout: 60000 }).split('\n');
  const crash = lines.filter((l) => /E AndroidRuntime|ANR in com\.louisiana/.test(l));
  const js = lines.filter((l) => /ReactNativeJS/.test(l));
  writeFileSync(join(OUT, 'app-log.txt'), [...js, '--- crashes ---', ...crash].join('\n'));
  check('no crash in the phone log', !crash.some((l) => /com\.louisiana/.test(l)), crash.join(' ').slice(0, 300));
} catch (e) { log('no phone log:', e.message); }
const ok = !error && results.length > 0 && results.every((r) => r.pass);
writeFileSync(join(OUT, 'result.json'), JSON.stringify({ scenario: name, control: CONTROL, ok, error, seconds: Math.round((Date.now() - t0) / 1000), results }, null, 2));
console.log(`walk ${name}${CONTROL ? ' (control)' : ''}: ${ok ? 'OK' : 'NOT OK'} in ${Math.round((Date.now() - t0) / 1000)}s ${error || ''}`);
process.exit(ok ? 0 : 1);
