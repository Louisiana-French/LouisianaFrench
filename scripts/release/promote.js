'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { openAppStore } = require('./appStore');
const { openPlayStore } = require('./playStore');
const { planPromotion } = require('./promotePlan');

const NAMES = { ios: 'App Store', android: 'Play Store' };

function openStore(platform, deps) {
  const { expo } = JSON.parse(fs.readFileSync(path.join(deps.root, 'app.json'), 'utf8'));
  if (platform === 'android') return openPlayStore({ ...deps, packageName: expo.android.package });
  const eas = JSON.parse(fs.readFileSync(path.join(deps.root, 'eas.json'), 'utf8'));
  return openAppStore({ ...deps, appId: eas.submit.production.ios.ascAppId });
}

/** One text file per store language: release-notes/1.0.5/en-US.txt. */
function readNotes(root, notesDir) {
  const dir = path.join(root, notesDir);
  if (!fs.existsSync(dir)) return {};
  const files = fs.readdirSync(dir).filter((file) => file.endsWith('.txt'));
  return Object.fromEntries(files.map((file) => [file.slice(0, -4), fs.readFileSync(path.join(dir, file), 'utf8').trim()]));
}

function describe({ steps, pending }, { version, notes, log }) {
  log(`Version ${version}`);
  for (const { name, build, done, says = [], skipped = [] } of steps) {
    log(`\n${name}: ${build ? `build ${build.number}, commit ${build.commit?.slice(0, 7)}` : 'no build'}`);
    for (const line of done ? [`Nothing to do: ${done}`] : [...says, ...skipped]) log(`  ${line}`);
  }
  const locales = [...new Set(pending.flatMap(({ locales: own }) => own))];
  for (const locale of locales) log(`\nWhat's New, ${locale}:\n  ${notes[locale].replaceAll('\n', '\n  ')}`);
}

/**
 * Sends a build that testers already have to the App Store and Google Play.
 * `deps`: { env, root, fetch, now, listEasBuilds(platform, version), ask(question), log }.
 */
async function promote(options, deps) {
  const { log } = deps;
  const { expo } = JSON.parse(fs.readFileSync(path.join(deps.root, 'app.json'), 'utf8'));
  const version = options.version ?? expo.version;
  const notesDir = `release-notes/${version}`;
  const notes = readNotes(deps.root, notesDir);
  const platforms = options.platform === 'all' ? ['ios', 'android'] : [options.platform];
  const settings = { ...options, version, track: options.track ?? 'internal' };

  // Both keys are checked before the first request, so a missing one stops the run early.
  const open = Object.fromEntries(platforms.map((platform) => [platform, openStore(platform, deps)]));
  const ctx = { stores: {}, easBuilds: {}, notes, notesDir };
  for (const platform of platforms) {
    ctx.easBuilds[platform] = deps.listEasBuilds(platform, version);
    ctx.stores[platform] = await open[platform].read(platform === 'ios' ? version : settings.track);
  }

  const plan = planPromotion(settings, ctx);
  describe(plan, { version, notes, log });
  log('');
  if (plan.errors.length) {
    plan.errors.forEach((error) => log(`error: ${error}`));
    log('Nothing was sent to either store.');
    return 1;
  }
  if (!plan.pending.length) return 0;
  if (options.dryRun) {
    log('Dry run: nothing was sent to either store.');
    return 0;
  }

  const where = plan.pending.map(({ name }) => name).join(' and ');
  const answer = await deps.ask(`Learners will get this. Type ${version} to send it to the ${where}: `);
  if (answer?.trim() !== version) {
    log('Cancelled. Nothing was sent to either store.');
    return 1;
  }
  return send(plan.pending, { open, ctx, log });
}

// The App Store goes first because a review can still be withdrawn. Google Play has no undo, so it
// is only touched once the App Store has said yes.
async function send(pending, { open, ctx, log }) {
  for (const [index, { platform, name, action }] of pending.entries()) {
    const say = (line) => log(`${name}: ${line}`);
    try {
      say(platform === 'ios' ? await open.ios.submit(action, ctx.stores.ios, say) : await open.android.promote(action, ctx.stores.android.production));
    } catch (error) {
      say(`FAILED. ${error.message}`);
      if (error.noAnswer) say('It may still have gone through. Check with: npm run release -- status');
      pending.slice(index + 1).forEach((next) => log(`${next.name}: not started. Nothing changed there.`));
      log('Once the cause is fixed, run the same command again. It skips what is already done.');
      return 1;
    }
  }
  log('Follow it with: npm run release -- status');
  return 0;
}

/** Where each store stands, for the stores whose key is set up on this computer. */
async function storeStatus(deps) {
  for (const [platform, keyName] of [['ios', 'ASC_KEY_PATH'], ['android', 'PLAY_KEY_PATH']]) {
    deps.log(`\n${NAMES[platform]}`);
    if (!deps.env[keyName]) {
      deps.log(`  Not checked: ${keyName} is not set.`);
      continue;
    }
    try {
      const lines = await openStore(platform, deps).status();
      lines.forEach((line) => deps.log(`  ${line}`));
    } catch (error) {
      deps.log(`  Not checked: ${error.message}`);
    }
  }
}

module.exports = { promote, storeStatus };
