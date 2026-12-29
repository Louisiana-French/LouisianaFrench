#!/usr/bin/env node
// One-off walkthrough of version 1.0.6 on an attached emulator. Never merged.
// Usage: LFV_APK=<apk> LFV_ATTACH=1 LFV_EMU_PORT=5554 WALK_SRC=<app checkout> node walk.mjs <scenario>
// Set WALK_CONTROL=1 on the 1.0.5 build: the scenario then expects what 1.0.5 did.

import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SRC = resolve(process.env.WALK_SRC || '.');
const OUT = resolve(process.env.LFV_EVIDENCE || 'walk-evidence');
const CONTROL = process.env.WALK_CONTROL === '1';
const SERIAL = `emulator-${process.env.LFV_EMU_PORT || 5554}`;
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
function seed(records, sql = null, raw = {}) {
  shell(`am force-stop ${APP}`);
  const db = pullDb();
  const put = db.prepare('insert or replace into catalystLocalStorage (key, value) values (?, ?)');
  for (const [key, value] of Object.entries(records)) put.run(key, JSON.stringify(value));
  for (const [key, value] of Object.entries(raw)) put.run(key, value);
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
const launch = () => shell(`am start -W -n ${APP}/.MainActivity`);
async function prepare() {
  await becomeRoot();
  shell('svc power stayon true');
  // The emulator's launcher can freeze, and its dialog then swallows taps. A freeze of our own app
  // is still caught from the phone log at the end.
  shell('settings put global hide_error_dialogs 1');
  for (const k of ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale']) shell(`settings put global ${k} 0`);
  // No network: nothing the app does can reach a server.
  tryShell('cmd connectivity airplane-mode enable');
  shell('settings put global auto_time 0');
  shell(`date -u @${Math.round(Date.now() / 1000)}`);
  tryShell('logcat -G 16M');
  tryShell('logcat -c');
  try { adb(['uninstall', APP]); } catch { /* not installed yet */ }
}
async function start(languageName, apk = process.env.LFV_APK) {
  await prepare();
  adb(['install', apk], { timeout: 180000 });
  launch();
  await find(byId('language-select-scroll'), { timeout: 90000, what: 'the Language choice' });
  await tap((n) => n.desc.includes(languageName) || n.text === languageName, languageName);
  await find(byId('home-scroll'), { timeout: 30000, what: 'Home' });
}
function openApp() { shell(`am force-stop ${APP}`); launch(); }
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
  // The typo in the second English of "to meet", Kouri-Vini Unit 5. The whole Lesson is played.
  async acquaintance() {
    await start('Kouri-Vini');
    const lesson = lessonOf('kreole', 'kreole_u05_l03');
    const good = 'make acquaintance of', bad = 'make acquintance of';
    const look = (name) => async (a) => {
      if (a.type !== 'intro_card') await answer(a);
      await tap(label('Translation alternative'), 'Translation alternative');
      await sleep(900);
      const words = (await screen()).map((n) => `${n.text} ${n.desc}`).join(' | ');
      shot(name);
      check(`${name}: ${CONTROL ? 'control, the typo' : 'spelled right'}`, words.includes(CONTROL ? bad : good) && !words.includes(CONTROL ? good : bad));
      if (a.type === 'intro_card') await tap(label('Continue'), 'Continue');
    };
    const at = (type) => lesson.activities.findIndex((a) => a.type === type && a.rowId === 'u05_w0013');
    await openLesson('kreole', lesson.id);
    await playLesson(lesson, { instead: { [at('intro_card')]: look('1-new-word'), [at('multiple_choice')]: look('2-after-answer') } });
    await home();
    check('the Lesson finishes and is saved', lessonSaved(readStore(), 'kreole', lesson.id));
  },

  // Issue 609: the English of kouzinn. The whole Lesson is played, with a picture of each place that shows it.
  async kouzinn() {
    await start('Kouri-Vini');
    const lesson = lessonOf('kreole', 'kreole_u10_l03');
    const good = 'cousin (female)', bad = 'kouzinn (female)';
    const look = (name) => async (a) => {
      await sleep(900);
      const words = (await screen()).map((n) => `${n.text} ${n.desc}`).join(' | ');
      shot(name);
      check(`${name}: ${CONTROL ? 'control, the old English' : 'the right English'}`, words.includes(CONTROL ? bad : good) && !words.includes(CONTROL ? good : bad));
      if (!a) return;
      if (a.type === 'intro_card') await tap(label('Continue'), 'Continue');
      else await answer(a);
    };
    const at = (type) => lesson.activities.findIndex((a) => a.type === type && (a.rowId === 'u10_w0015' || a.pairs?.some((p) => p.right === 'kouzinn')));
    await openLesson('kreole', lesson.id);
    await playLesson(lesson, { instead: { [at('intro_card')]: look('1-new-word'), [at('multiple_choice')]: look('2-choice'), [at('match_pairs')]: look('3-match') } });
    await home();
    check('the Lesson finishes and is saved', lessonSaved(readStore(), 'kreole', lesson.id));
  },

  // Version, permissions, one Home, hidden test screen, account links.
  async basics() {
    await start('Louisiana French');
    shot('1-home');
    const pkg = shell(`dumpsys package ${APP}`);
    const version = pkg.match(/versionName=(\S+)/)?.[1];
    check(`the app says it is ${CONTROL ? '1.0.5' : '1.0.6'}`, version === (CONTROL ? '1.0.5' : '1.0.6'), version);
    const asked = [...new Set([...pkg.matchAll(/^\s+(android\.permission\.[A-Z_]+)/gm)].map((m) => m[1].replace('android.permission.', '')))];
    const extra = asked.filter((p) => ['SYSTEM_ALERT_WINDOW', 'VIBRATE', 'READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE'].includes(p));
    check(CONTROL ? 'control: 1.0.5 asks for permissions it does not use' : 'no unused permission is asked for', CONTROL ? extra.length > 0 : extra.length === 0, `asks for ${asked.join(', ')}`);

    for (const [open, back, screenId] of [['home-dictionary-control', 'dictionary-home-button', 'dictionary-screen'], ['home-hub-control', 'advanced-home-button', 'speech-practice-hub']]) {
      await tap(byId(open), open);
      await find(byId(screenId));
      await tap(byId(back), 'Home');
      await find(byId('home-scroll'));
    }
    await sleep(800);
    shell('input keyevent KEYCODE_BACK');
    await sleep(2500);
    const front = shell('dumpsys activity activities').match(/(?:topResumedActivity|mResumedActivity)[^\n]*/)?.[0] || '';
    shot('2-after-one-back-from-home');
    check(CONTROL ? 'control: in 1.0.5 Back stays in the app' : 'Back leaves the app from Home, after visiting two screens', front.includes(APP) === CONTROL, front.trim());

    openApp();
    const boy = await reach(byId('home-tboy'), 'T-Boy');
    const [x, y] = mid(boy);
    shell(Array(12).fill(`input tap ${x} ${y}`).join('; '));
    await sleep(1500);
    const opened = await appears(byId('debug-catalog-modal'), 4000);
    shot('3-after-12-taps-on-t-boy');
    check(CONTROL ? 'control: 1.0.5 opens the test screen' : 'tapping T-Boy 12 times opens nothing', opened === CONTROL);
    if (CONTROL) throw new Done();

    openApp();
    await tap(byId('home-pelican'), 'the About menu');
    await find(byId('home-about-menu'));
    check('the About menu has no Account row', !(await screen()).some(byId('about-menu-account')));
    await tap(byId('about-menu-section'), 'About Us');
    shot('4-about-menu');
    await tap(byId('about-menu-leaf-privacy'), 'Privacy');
    await find(byId('about-text-modal'));
    shot('5-privacy');
    await tap(byId('about-text-close'), 'Close');
    await find(byId('home-scroll'));
    const scheme = JSON.parse(readFileSync(join(SRC, 'app.json'), 'utf8')).expo.scheme;
    shell(`am start -W -n ${APP}/.MainActivity -a android.intent.action.VIEW -d '${scheme}://auth/callback?code=smoke'`);
    await sleep(3000);
    const nodes = await screen();
    shot('6-after-an-account-link');
    check('an account link opens no account window', nodes.some(byId('home-scroll')) && !nodes.some((n) => /sign in|sign-in|password/i.test(n.text + n.desc + n.id)), seen(nodes));
  },

  // An answer that lists several forms: any one is right.
  formsFrench: () => forms('Louisiana French', 'cajun', 'cajun_u03_l04', { 4: ['cont', 'content', 'contente'], 13: ['nerv', 'nerveuse', 'nerveux'] }),
  formsKouriVini: () => forms('Kouri-Vini', 'kreole', 'kreole_u02_l03', { 12: ['zo', 'zot', 'Vouzòt'] }),
  formsKouriVini8: () => forms('Kouri-Vini', 'kreole', 'kreole_u08_l02', { 2: ['no nou zz', 'nou', 'nouzòt'] }),
  async formsBuild() {
    await start('Kouri-Vini');
    const lesson = lessonOf('kreole', 'kreole_u08_review');
    await openLesson('kreole', lesson.id);
    await playLesson(lesson, { instead: { 1: async (a) => {
      for (const word of [...a.answerTokens].reverse()) {
        await tap((n) => label(word)(n), `the word ${word}`, { pick: (hits) => hits.reduce((p, q) => (q.y1 >= p.y1 ? q : p)) });
        await sleep(150);
      }
      await checkBtn();
      const verdict = await waitVerdict();
      shot('1-forms-in-another-order');
      check('the forms can be built in any order', verdict === 'Correct!', `${[...a.answerTokens].reverse().join(' ')}: ${verdict}`);
      if (verdict !== 'Correct!') throw new Failed('the build card refused the forms');
    } } });
    shot('2-review-complete');
    await home();
    check('the Unit 8 Review finishes and is saved', lessonSaved(readStore(), 'kreole', lesson.id));
  },

  // A finished Lesson is saved before Mistake Review opens.
  async leaveMistakes() {
    await start('Louisiana French');
    const lesson = lessonOf('cajun', 'cajun_u01_l01');
    await tap(byId('home-plan-cta'), 'Start your new lesson');
    const total = lesson.activities.length;
    await playLesson(lesson, { to: 1 });
    await find(byText(`2 / ${total}`));
    await skipQuestion();
    for (let i = 2; i < total; i++) {
      const a = lesson.activities[i];
      await find(byText(`${i + 1} / ${total}`), { what: `question ${i + 1}` });
      if (a.type === 'intro_card') await tap(label('Continue'), 'Continue');
      else { await answer(a); await next(); }
    }
    await find(byId('mistake-review-screen'), { what: 'Mistake Review at the end of the Lesson' });
    shot('1-mistake-review-after-the-lesson');
    if (CONTROL) shell('input keyevent KEYCODE_BACK');
    else await tap(byId('mistake-review-home-button'), 'Home');
    await find(byId('home-scroll'));
    openApp();
    await find(byId('home-scroll'));
    await sleep(1500);
    shot('2-home-after-leaving-and-reopening');
    const line = await stats();
    let store = readStore();
    const xp = store.lf_profile_cajun?.xp || 0;
    if (CONTROL) {
      check('control: 1.0.5 loses the Lesson and its XP', xp === 0 && !lessonSaved(store, 'cajun', lesson.id), `XP ${xp}, Home says "${line}"`);
      throw new Done();
    }
    check('the Lesson is done and its 140 XP are kept', xp === 140 && lessonSaved(store, 'cajun', lesson.id), `XP ${xp}, Home says "${line}"`);
    await tap(byDesc('Mistakes, 1 pending'), 'Mistakes');
    await find(byId('mistake-review-screen'));
    await answer(lesson.activities[1]);
    await next();
    await find(byDesc('Mistakes, none pending'), { what: 'an empty Mistakes badge' });
    openApp();
    await find(byDesc('Mistakes, none pending'));
    store = readStore();
    shot('3-home-after-fixing-the-mistake');
    check('fixing the mistake later adds the last 10 XP', store.lf_profile_cajun.xp === 150, `XP ${store.lf_profile_cajun.xp}`);
  },

  // Doing the same Lesson twice in one day must not push its Words out of Daily Review.
  async repeatLesson() {
    await start('Louisiana French');
    const lesson = lessonOf('cajun', 'cajun_u01_l01');
    const cards = lesson.activities.map((a) => a.cardId);
    const round = async () => {
      await openLesson('cajun', lesson.id);
      await playLesson(lesson);
      await home();
      const s = readStore().lf_review_state;
      return cards.map((c) => s[c]);
    };
    const first = await round();
    const second = await round();
    const days = (list) => [...new Set(list.map((c) => c.interval))].sort((a, b) => a - b).join(', ');
    const kept = second.every((c, i) => c.nextReviewAt === first[i].nextReviewAt);
    check(CONTROL ? 'control: 1.0.5 moves the review dates' : 'the review dates stay', kept !== CONTROL, `days until review: ${days(first)}, then ${days(second)}`);
    moveClock(1.1);
    openApp();
    await find(byId('home-scroll'));
    await sleep(1500);
    const badge = (await find((n) => n.id === 'home-review-control')).desc;
    shot('1-home-the-next-day');
    const due = Number(badge.match(/(\d+) due/)?.[1] || 0);
    check(CONTROL ? 'control: in 1.0.5 nothing comes back the next day' : 'its Words come back in Daily Review the next day', CONTROL ? due === 0 : due > 0, badge);
    if (CONTROL) throw new Done();
    await tap(byId('home-review-control'), 'Review');
    await find(byId('daily-review-screen'));
    shot('2-daily-review');
  },

  // Saved dates from a phone whose clock was ahead, and records of Cards that are gone.
  async oldDates() {
    await start('Kouri-Vini');
    const card = lessonOf('kreole', 'kreole_u01_l02').activities.find((a) => a.type === 'multiple_choice');
    const far = new Date(deviceNow().getTime() + 5 * 365 * 86400000).toISOString();
    const rec = { repetitions: 1, interval: 1, easeFactor: 2.5, lapses: 0 };
    const state = { [card.cardId]: { ...rec, nextReviewAt: far } };
    for (let i = 1; i <= 3; i++) state[`kreole:gone_${i}:mc`] = { ...rec, nextReviewAt: far };
    seed({ lf_review_state: state, lf_word_progress: { [`kreole:${card.rowId}`]: { seen: 1, correct: 1, wrong: 0, status: 'learning' } } });
    openApp();
    await find(byId('home-scroll'));
    await sleep(2000);
    const badge = (await find((n) => n.id === 'home-review-control')).desc;
    shot('1-home');
    const left = Object.keys(readStore().lf_review_state);
    if (CONTROL) {
      check('control: in 1.0.5 the Card stays away for five years', !/due/.test(badge), badge);
      check('control: 1.0.5 keeps the records of Cards that are gone', left.length === 4, left.length);
      throw new Done();
    }
    check('a Card dated five years ahead is due now', badge === 'Review, 1 due', badge);
    check('records of Cards that are gone are removed, the live one stays', left.length === 1 && left[0] === card.cardId, left.join(', '));
    await tap(byId('home-review-control'), 'Review');
    await matchesCard(card, 0, 1);
    await answer(card);
    await next();
    await find(byId('lesson-complete-scroll'));
    const after = readStore().lf_review_state[card.cardId];
    check('after the answer its date is back to normal', Date.parse(after.nextReviewAt) - deviceNow().getTime() < 40 * 86400000, JSON.stringify(after));
    shot('2-review-complete');
  },

  // Damaged saved progress: the text is copied before a new save replaces it.
  async damagedProgress() {
    await start('Louisiana French');
    const damaged = '{"cajun:u01_w0001":{"seen":9,"correct":9,"wrong":0,"sta';
    seed({}, null, { lf_word_progress: damaged });
    openApp();
    await tap(byId('home-plan-cta'), 'Start your new lesson');
    await playLesson(lessonOf('cajun', 'cajun_u01_l01'), { to: 2 });
    shot('1-the-lesson-goes-on');
    const store = readStore();
    const copy = store.lf_word_progress_unreadable;
    check(CONTROL ? 'control: 1.0.5 replaces the damaged text without a copy' : 'the damaged text is kept as a copy', CONTROL ? copy === undefined : copy === damaged, String(copy));
    check('new answers are saved', store.lf_word_progress?.['cajun:u01_w0001']?.seen >= 1, JSON.stringify(store.lf_word_progress));
  },

  // The phone refuses to save for a while: Continue on a New word card must stay usable.
  async failedSave() {
    await start('Kouri-Vini');
    const until = Math.round(deviceNow().getTime() / 1000) + 100;
    seed({}, `create trigger full before insert on catalystLocalStorage when cast(strftime('%s','now') as integer) < ${until} begin select raise(abort, 'database or disk is full'); end`);
    launch();
    await tap(byId('home-plan-cta'), 'Start your new lesson');
    await find(byText('1 / 15'));
    await tap(label('Continue'), 'Continue');
    await sleep(2500);
    const stayed = (await screen()).some(byText('1 / 15'));
    const secondsLeft = until - deviceNow().getTime() / 1000;
    shot('1-continue-while-saving-fails');
    if (!check('while saving fails the card stays', stayed && secondsLeft > 0, `${Math.round(secondsLeft)} s before saving works again`)) throw new Failed('the setup did not hold');
    await sleep(Math.max(0, secondsLeft + 3) * 1000);
    await tap(label('Continue'), 'Continue');
    const moved = await appears(byText('2 / 15'), 8000);
    shot('2-continue-when-saving-works-again');
    check(CONTROL ? 'control: in 1.0.5 Continue stays stuck' : 'Continue works once saving does', moved !== CONTROL);
  },

  // Words typed without accents or apostrophes.
  async dictionary() {
    await start('Louisiana French');
    const look = async (typed, want, n) => {
      const field = await find((x) => x.cls === 'android.widget.EditText', { what: 'the search box' });
      tapNode(field);
      await sleep(500);
      shell('input keyevent KEYCODE_MOVE_END');
      shell(`input keyevent ${Array(20).fill('KEYCODE_DEL').join(' ')}`);
      typeText(typed);
      await sleep(400);
      await hideKeyboard();
      await sleep(800);
      const nodes = await screen();
      const bare = (t) => plain(t).toLowerCase().replace(/'/g, '');
      const hit = nodes.some((x) => x.cls !== 'android.widget.EditText' && x.text && bare(x.text).includes(bare(typed)));
      const none = nodes.some(byText('No matches found.'));
      shot(`${n}-search-${typed.replace(/\W+/g, '-')}`);
      check(CONTROL ? `control: 1.0.5 finds nothing for "${typed}"` : `"${typed}" finds words such as "${want}"`, CONTROL ? none : hit, seen(nodes));
    };
    const words = (lang, re) => CATALOG[lang].flatMap((l) => l.words || []).find((w) => re.test(w.target))?.target;
    await tap(byId('home-dictionary-control'), 'Dictionary');
    await find(byId('dictionary-screen'));
    await look('ca va', words('cajun', /^ça va/i), 1);
    await look('jaime', words('cajun', /^j[’']aime/i), 2);
    await tap(byId('dictionary-home-button'), 'Home');
    await tap(byId('home-language-flag'), 'the flag');
    await find(byText('Kouri-Vini'));
    await sleep(800);
    await tap(byId('home-dictionary-control'), 'Dictionary');
    await find(byId('dictionary-screen'));
    await look('lekol', words('kreole', /lékòl/i), 3);
    await look('maer', words('kreole', /^mær/i), 4);
  },

  // What a screen reader is told after an answer, read from Android's accessibility events.
  async sayIfRight() {
    await start('Louisiana French');
    const lesson = lessonOf('cajun', 'cajun_u01_l01');
    log('TalkBack on this image:', tryShell('pm list packages | grep -i talkback') || 'no');
    const spoken = async (name) => {
      const btn = await find((n) => n.desc === 'Check answer' && tappable(n), { what: 'Check' });
      const out = [];
      const child = spawn('adb', ['-s', SERIAL, 'shell', 'uiautomator', 'events'], { stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', (d) => out.push(String(d)));
      child.stderr.on('data', (d) => out.push(String(d)));
      await sleep(5000);
      tapNode(btn);
      await sleep(5000);
      tryShell('pkill -f uiautomator');
      child.kill();
      await sleep(1500);
      const text = out.join('');
      writeFileSync(join(OUT, `${name}-events.txt`), text);
      return text.split('\n').filter((l) => /TYPE_ANNOUNCEMENT/.test(l)).map((l) => l.match(/Text: \[([^\]]*)\]/)?.[1] ?? l);
    };
    await tap(byId('home-plan-cta'), 'Start your new lesson');
    await playLesson(lesson, { to: 1 });
    await find(byText('2 / 15'));
    const a = lesson.activities[1];
    const wrong = a.options.find((o) => o !== a.answer);
    await tap((n) => n.desc === wrong && n.clickable, wrong);
    const first = await spoken('wrong');
    await find(byText('Not quite'));
    shot('1-wrong');
    if (CONTROL) { check('control: 1.0.5 says nothing', first.length === 0, first.join(' / ')); throw new Done(); }
    check('a wrong answer is said', first.some((t) => t.startsWith('Not quite')), first.join(' / ') || 'nothing announced');
    await tap(label('Try again'), 'Try again');
    await tap((n) => n.desc === a.answer && n.clickable, a.answer);
    const second = await spoken('right');
    await correct();
    shot('2-right');
    check('a right answer is said', second.some((t) => t.startsWith('Correct')), second.join(' / ') || 'nothing announced');
  },

  // Leaving Speech Practice during a recording lets go of the microphone.
  async leaveRecording() {
    await start('Louisiana French');
    const mic = () => tryShell(`appops get ${APP} RECORD_AUDIO`) || '';
    await tap(byId('home-hub-control'), 'Hub');
    await tap(byId('speech-practice-record'), 'Record');
    if (await appears((n) => /permission_allow/.test(n.id), 8000)) await tap((n) => /permission_allow_(foreground_only|one_time)_button/.test(n.id), 'the microphone permission');
    await find(byId('speech-practice-stop'), { what: 'Stop recording' });
    await sleep(2000);
    const during = mic();
    shot('1-recording');
    await tap(byId('advanced-home-button'), 'Home');
    await find(byId('home-scroll'));
    await sleep(2500);
    const after = mic();
    shot('2-home');
    check('the microphone is in use while recording', /running/.test(during), during.replace(/\s+/g, ' '));
    check('it is free after going Home', !/running/.test(after), after.replace(/\s+/g, ' '));
    await tap(byId('home-plan-cta'), 'Start your new lesson');
    await playLesson(lessonOf('cajun', 'cajun_u01_l01'), { to: 2 });
    check('a Lesson works right after', true);
    await leaveLesson();
    await tap(byId('home-hub-control'), 'Hub');
    await tap(byId('speech-practice-record'), 'Record');
    await find(byId('speech-practice-stop'), { what: 'a second recording' });
    shot('3-recording-again');
    check('recording works again later', true);
  },

  // The bug report form with a long text of several lines. Nothing is sent: the phone has no network and no mail account.
  async bugReport() {
    await start('Louisiana French');
    await tap(byId('home-pelican'), 'the About menu');
    await tap(byId('about-menu-support'), 'Support');
    await find(byId('bug-report-sheet'));
    const fill = async (name, texts) => {
      await tap(byDesc(name), name);
      await sleep(600);
      for (const [i, t] of texts.entries()) { if (i) shell('input keyevent KEYCODE_ENTER'); typeText(t); }
      await sleep(500);
      // Back closes the keyboard first, and the form only without one.
      if (/mInputShown=true/.test(shell('dumpsys input_method'))) shell('input keyevent KEYCODE_BACK');
      await sleep(1000);
    };
    await fill('Bug report name', ['Smoke Test']);
    await fill('Bug report email', ['smoke@example.com']);
    await fill('Bug report description', ['The first line', 'a second line ']);
    // Typed in small steps: adb types faster than any keyboard, and the field then drops letters.
    const box = byDesc('Bug report description');
    await tap(box, 'the description');
    shell('input keyevent KEYCODE_MOVE_END');
    let length = 0;
    for (let i = 0; i < 40 && length < 2000; i++) {
      for (let k = 0; k < 6; k++) { typeText('x'.repeat(20)); await sleep(120); }
      length = (await find(box)).text.length;
    }
    for (let k = 0; k < 4; k++) typeText('yyyyy');
    if (/mInputShown=true/.test(shell('dumpsys input_method'))) shell('input keyevent KEYCODE_BACK');
    await sleep(1000);
    if (!(await screen()).some(byId('bug-report-sheet'))) throw new Failed('the form closed');
    const text = (await find(byDesc('Bug report description'))).text;
    shot('1-form');
    check('the text stops at 2,000 characters', text.length === 2000, text.length);
    await tap(byDesc('Submit bug report'), 'Submit');
    await tap(byDesc('Accept and send bug report'), 'Accept and send');
    await sleep(4000);
    shot('2-after-send');
    const sent = adb(['logcat', '-d']).split('\n').filter((l) => /START u0/.test(l) && /mailto/.test(l));
    const nodes = seen(await screen());
    check('the app hands the report to the mail app, or says that there is none', sent.length > 0 || /No email app|Failed to open/.test(nodes), sent.length ? 'mail app asked to open' : nodes);
  },

  // Real progress made in 1.0.5, then 1.0.6 installed over it.
  async upgrade() {
    await start('Kouri-Vini', process.env.WALK_OLD_APK);
    check('the first install is 1.0.5', /versionName=1\.0\.5/.test(shell(`dumpsys package ${APP}`)));
    const [done, half] = ['kreole_u01_l01', 'kreole_u01_l02'].map((id) => lessonOf('kreole', id));
    await tap(byId('home-plan-cta'), 'Start your new lesson');
    await playLesson(done);
    await home();
    await openLesson('kreole', half.id);
    const n = half.activities.findIndex((a) => a.type !== 'intro_card');
    await playLesson(half, { to: n });
    await skipQuestion();
    await find(byText(`${n + 2} / ${half.activities.length}`));
    await leaveLesson();
    await sleep(1000);
    shot('1-home-in-1.0.5');
    const line = await stats();
    shell(`am force-stop ${APP}`);
    const before = readStore();
    adb(['install', '-r', process.env.LFV_APK], { timeout: 180000 });
    check('1.0.6 installs over it', /versionName=1\.0\.6/.test(shell(`dumpsys package ${APP}`)));
    launch();
    await find(byId('home-scroll'), { timeout: 60000 });
    await sleep(1500);
    shot('2-home-after-the-update');
    check('Home shows the same XP, streak and mastery', (await stats()) === line, line);
    const after = readStore();
    const keys = ['lf_word_progress', 'lf_lesson_progress', 'lf_profile_kreole', 'lf_review_state', 'lf_pending_mistakes'];
    const lost = keys.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    check('nothing saved is lost or changed', lost.length === 0 && keys.every((k) => before[k]), lost.join(', ') || `${Object.keys(after.lf_review_state).length} cards, ${Object.keys(after.lf_word_progress).length} words`);
    await tap(byDesc('Mistakes, 1 pending'), 'Mistakes');
    await find(byId('mistake-review-screen'));
    await answer(half.activities[n]);
    await next();
    await find(byDesc('Mistakes, none pending'));
    check('the mistake made in 1.0.5 can be fixed', true);
    await openLesson('kreole', half.id);
    await playLesson(half);
    await home();
    openApp();
    await find(byId('home-scroll'));
    await sleep(1500);
    shot('3-home-at-the-end');
    check('the half-done Lesson can be finished', lessonSaved(readStore(), 'kreole', half.id));
  },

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

  // Back while the last answer of a Lesson is still being saved. The phone's database counts to a high
  // number each time the XP is saved, so that one save takes seconds.
  async lateSave() {
    await start('Louisiana French');
    const lesson = lessonOf('cajun', 'cajun_u01_l01');
    seed({}, `create view slow as with recursive c(x) as (values(1) union all select x + 1 from c where x < 40000000) select count(*) as n from c;
      create trigger slow_xp before insert on catalystLocalStorage when new.key = 'lf_profile_cajun' begin select n from slow; end;`);
    launch();
    await tap(byId('home-plan-cta'), 'Start your new lesson');
    const last = lesson.activities.length - 1;
    await playLesson(lesson, { to: 1 });
    const second = lesson.activities[1];
    await find(byText(`2 / ${last + 1}`));
    tryShell('dumpsys media.metrics --clear');
    await tap((n) => n.desc === second.options.find((o) => o !== second.answer) && n.clickable, 'a wrong option');
    await checkBtn();
    await find(byText('Not quite'));
    await sleep(1500);
    writeFileSync(join(OUT, 'sound-of-a-wrong-answer.txt'), `${tryShell('dumpsys media.metrics')}\n====\n${tryShell('dumpsys media.audio_flinger')}`);
    await tap(label('Try again'), 'Try again');
    await answer(second);
    await next();
    await playLesson(lesson, { from: 2, to: last });
    await find(byText(`${last + 1} / ${last + 1}`));
    await answer(lesson.activities[last]);
    const button = await find(label('Next Question'));
    const [x, y] = mid(button);
    const t0 = Date.now();
    shell(`input tap ${x} ${y}; sleep 0.4; input keyevent KEYCODE_BACK`);
    const left = await appears(byId('home-scroll'), 5000);
    shot('1-home-while-the-lesson-is-saved');
    const before = left && !lessonSaved(readStore(), 'cajun', lesson.id);
    if (!check('Back opens Home before the Lesson is saved', left && before, `${Date.now() - t0} ms after Next Question`)) throw new Failed('the setup did not hold');
    for (let i = 0; i < 40 && !lessonSaved(readStore(), 'cajun', lesson.id); i++) await sleep(1000);
    check('the Lesson is saved later', lessonSaved(readStore(), 'cajun', lesson.id), `${Date.now() - t0} ms, XP ${readStore().lf_profile_cajun?.xp}`);
    await sleep(3000);
    const nodes = await screen();
    shot('2-after-the-save');
    const stayed = nodes.some(byId('home-scroll'));
    check(CONTROL ? 'control: in 1.0.6 the end screen takes the place of Home' : 'Home stays open', stayed !== CONTROL, seen(nodes));
    if (!CONTROL) check('Home shows the finished Lesson', nodes.some((n) => /1 \/ 7 lessons/.test(n.text + n.desc)) || /Part 2/.test(seen(nodes)), seen(nodes));
  },

  // A typing question stays silent until the learner asks for the Word. Counted from the phone's own list of started sounds.
  async typingSilent() {
    await start('Louisiana French');
    const lesson = lessonOf('cajun', 'cajun_u01_l02');
    const total = lesson.activities.length;
    if (lesson.activities[1].type !== 'typing') throw new Failed('the second question is not a typing question');
    // Only sounds of this app: the phone's own tap clicks are in the same list, under another user id.
    const uid = shell(`dumpsys package ${APP}`).match(/(?:appId|userId|uid)=(\d+)/)[1];
    log('app uid', uid);
    let dumps = 0;
    const plays = () => {
      const text = tryShell('dumpsys media.metrics') || '';
      writeFileSync(join(OUT, `sounds-${++dumps}.txt`), text);
      return new Set(text.split('\n').filter((l) => /audio\.track\.\d+/.test(l) && /event#=start,/.test(l) && l.includes(`(${uid}, `)).map((l) => l.trim())).size;
    };
    await openLesson('cajun', lesson.id);
    await find(byText(`1 / ${total}`));
    await sleep(4000);
    const word = plays();
    check('the New word card plays its Word, so sounds can be counted', word > 0, `${word} started`);
    await tap(label('Continue'), 'Continue');
    await find(byText(`2 / ${total}`));
    await sleep(4000);
    const opened = plays() - word;
    shot('1-typing-question');
    check(CONTROL ? 'control: before the change the question plays its Word' : 'the typing question stays silent', CONTROL ? opened > 0 : opened === 0, `${opened} started in 4 seconds`);
    const before = plays();
    await tap(label('Play the word'), 'Tap to hear the word');
    await sleep(3000);
    check('Tap to hear the word plays it', plays() > before, `${plays() - before} started`);
    await typeAnswer(plain(lesson.activities[1].answer));
    await checkBtn();
    check('the answer is right', (await waitVerdict()) === 'Correct!');
    shot('2-right-answer');
  },

  // Answering makes no beep. Plays Unit 1 Lesson 4: each question wrong, then right; the second of a type is skipped.
  // Counts the sounds this app starts from the moment of the answer, from the phone's own list.
  async answersSilent() {
    await start('Louisiana French');
    const lesson = lessonOf('cajun', 'cajun_u01_l04');
    const total = lesson.activities.length;
    const uid = shell(`dumpsys package ${APP}`).match(/(?:appId|userId|uid)=(\d+)/)[1];
    const starts = () => new Set((tryShell('dumpsys media.metrics') || '').split('\n').filter((l) => /audio\.track\.\d+/.test(l) && /event#=start,/.test(l) && l.includes(`(${uid}, `)).map((l) => l.trim()));
    const during = async (act) => {
      await sleep(1200);
      const old = starts();
      await act();
      await sleep(1800);
      return [...starts()].filter((l) => !old.has(l)).length / unit;
    };
    // On a long card the button sits below the edge, and only a swipe through the middle scrolls the card.
    const roll = async (pred) => {
      for (let t = 0; t < 4 && !(await screen()).some((n) => pred(n) && mid(n)[1] < 2200); t++) { shell('input swipe 540 1500 540 800 350'); await sleep(700); }
    };
    let unit = 1; // how many lines the phone writes for one sound
    const judge = (name, n, words) => {
      if (CONTROL) check(`control, ${name}: a beep plays today`, n > words, `${n} started, ${words} of them Words`);
      else check(`${name}: no beep`, n <= words, `${n} started, up to ${words} expected`);
    };
    const bottom = { pick: (hits) => hits.reduce((x, y) => (y.y1 >= x.y1 ? y : x)) };
    await openLesson('cajun', lesson.id);
    await sleep(4000);
    const own = (await find(byText(`1 / ${total}`))) && lesson.activities[0].type === 'intro_card' ? starts().size : 0;
    check('the first card plays one Word, so sounds can be counted', own > 0, `${own} lines for one Word`);
    unit = own || 1;
    const seenTypes = {};
    const shots = new Set();
    for (let i = 0; i < total; i++) {
      const a = lesson.activities[i];
      const at = `question ${i + 1}, ${a.type}`;
      await find(byText(`${i + 1} / ${total}`), { what: at });
      if (a.type === 'intro_card') { await roll(label('Continue')); await tap(label('Continue'), 'Continue'); continue; }
      const nth = (seenTypes[a.type] = (seenTypes[a.type] ?? 0) + 1);
      await sleep(2500);
      if (nth === 2) {
        judge(`${at}, skipped`, await during(async () => { await tap(label('Skip'), 'Skip'); await find(byText('Skipped')); }), 0);
        await roll(label('Continue'));
        await tap(label('Continue'), 'Continue');
        continue;
      }
      if (a.type === 'match_pairs') {
        const j = a.pairs.findIndex((p) => p.right !== a.pairs[0].right && p.left !== a.pairs[0].left);
        await tap((n) => n.desc === a.pairs[0].left && mid(n)[0] < 540, 'a left item');
        judge(`${at}, wrong`, await during(async () => { await tap((n) => n.desc === a.pairs[j].right && mid(n)[0] >= 540, 'a wrong right item'); await find(byText('Not quite')); }), a.pairs[j].audioKey ? 1 : 0);
        await tap(label('Try Again'), 'Try Again');
        judge(`${at}, right`, await during(() => answer(a)), a.pairs.filter((p) => p.audioKey).length);
      } else {
        if (a.type === 'typing') await typeAnswer('zzz');
        else if (a.type === 'sentence_build') { for (const w of [...a.answerTokens].reverse()) { await tap(label(w), w, bottom); await sleep(200); } }
        else { const o = a.options.find((x) => x !== a.answer); await tap((n) => n.desc === o && n.clickable, o); }
        judge(`${at}, wrong`, await during(async () => { await checkBtn(); await find(byText('Not quite')); }), 0);
        if (!shots.has('wrong')) { shots.add('wrong'); shot('1-wrong-answer'); }
        await tap(label('Try Again'), 'Try Again');
        await sleep(600);
        if (a.type === 'typing') await typeAnswer(plain(a.answer));
        else if (a.type === 'sentence_build') {
          // The words are still in the answer line, so take them back first.
          for (const w of a.answerTokens) { await tap(label(w), w, { pick: (hits) => hits.reduce((x, y) => (y.y1 < x.y1 ? y : x)) }); await sleep(200); }
          for (const w of a.answerTokens) { await tap(label(w), w, bottom); await sleep(200); }
        } else await tap((n) => n.desc === a.answer && n.clickable, a.answer);
        const n = await during(async () => { await checkBtn(); await correct(); });
        judge(`${at}, right`, n, a.type === 'sentence_build' ? 1 : 0);
        if (a.type === 'sentence_build') { check('the built sentence still plays', n > 0, `${n} started`); shot('2-right-sentence'); }
      }
      await roll(label('Next Question'));
      await next();
    }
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
    check('progress is saved and the app opens again', lessonSaved(store, 'kreole', lesson.id) && (await appears(byId('home-scroll'))), `XP ${store.lf_profile_kreole?.xp}`);
    // Since 1.0.6 an answer before the Card's date leaves the date alone, so only the Daily Review Card, which was due, moves.
    const [early, due] = [cards.slice(0, -1), cards.at(-1)];
    check('early answers leave the saved dates, the due Card moves by the longest step', early.every((c, k) => c.nextReviewAt === state[lesson.activities[k].cardId].nextReviewAt) && due.interval === 36500 && cards.every((c) => !Number.isNaN(Date.parse(c.nextReviewAt))), `${early[0].nextReviewAt}, ${due.nextReviewAt}`);
    shot('4-home-after-restart');
  }
};

class Done extends Error {}

// `wanted` maps a question to [a wrong text, the form to type, a form that must then be shown as also right].
async function forms(languageName, language, id, wanted) {
  await start(languageName);
  const lesson = lessonOf(language, id);
  await openLesson(language, id);
  const instead = {};
  for (const [i, [bad, good, other]] of Object.entries(wanted)) {
    instead[i] = async (a) => {
      await typeAnswer(plain(bad));
      await checkBtn();
      check(`"${bad}" is wrong for "${a.english}"`, (await waitVerdict()) === 'Not quite');
      await tap(label('Try again'), 'Try again');
      await sleep(500);
      const typed = await typeAnswer(plain(good));
      await checkBtn();
      const verdict = await waitVerdict();
      shot(`${good}-verdict`);
      if (CONTROL) { check(`control: 1.0.5 refuses "${good}"`, verdict !== 'Correct!', verdict); throw new Done(); }
      if (!check(`"${good}" alone is right for "${a.english}"`, verdict === 'Correct!', `typed "${typed}": ${verdict}`)) throw new Failed('refused');
      const also = (await screen()).find((n) => n.text.startsWith('Also: '))?.text;
      check(`the screen also shows "${other}"`, Boolean(also?.includes(other)), also);
    };
  }
  await playLesson(lesson, { instead });
  shot('lesson-complete');
  await home();
  check('the Lesson finishes and is saved', lessonSaved(readStore(), language, id));
}


async function appears(pred, timeout = 12000) {
  try { await find(pred, { timeout }); return true; } catch (e) { if (/froze|read the screen/.test(e.message)) throw e; return false; }
}
async function waitVerdict() {
  const n = await find((x) => ['Correct!', 'Not quite', 'Let’s move on'].includes(x.text), { timeout: 8000, what: 'a verdict' });
  return n.text;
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
