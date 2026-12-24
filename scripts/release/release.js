#!/usr/bin/env node
'use strict';

const { spawnSync } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
const { parseArgs, planRelease } = require('./plan');
const { promote, storeStatus } = require('./promote');

const ROOT = process.cwd();
const USAGE = `Usage: npm run release -- [release|preflight|status|promote] [flags]

  --platform ios|android|all   default: all
  --build production|preview   default: production (preview = install links, dev database)
  --track internal|closed|open Android track for production builds, default: internal
  --no-submit                  build only, skip store upload
  --submit-only                submit the latest production build without rebuilding
  --dry-run                    show the plan and the eas commands, run nothing
  --yes                        skip the confirmation prompt

promote sends a tested build to the App Store and Google Play:
  --platform ios|android|all   default: all
  --version 1.2.3              default: the version in app.json
  --rollout all|1-100          share of learners who get it first, default: 20
  --apple-release auto|manual  after Apple approves, default: auto
  --track internal|closed|open where you tested the Android build, default: internal
  --ios-build, --android-build a build number, default: the newest tested build
  --dry-run                    show the plan, change nothing`;

function capture(cmd, args) {
  const result = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8' });
  if (result.error || result.status !== 0) return null;
  return result.stdout.trim();
}

function environmentLines(name) {
  return (capture('eas', ['env:list', name, '--include-sensitive', '--format', 'short']) || '').split('\n');
}

// The E2E flag can come from the EAS environment or the eas.json build profile.
function setsE2eFlag(name, lines) {
  const profileEnv = require(path.join(ROOT, 'eas.json')).build?.[name]?.env || {};
  return 'EXPO_PUBLIC_E2E' in profileEnv || lines.some((l) => l.startsWith('EXPO_PUBLIC_E2E='));
}

function environmentHost(lines) {
  const line = lines.find((l) => l.startsWith('EXPO_PUBLIC_SUPABASE_URL='));
  if (!line) return null;
  try {
    return new URL(line.slice(line.indexOf('=') + 1).replace(/"/g, '')).host;
  } catch {
    return null;
  }
}

function gatherContext() {
  const fetched = capture('git', ['fetch', 'origin', 'main', '--quiet']) !== null;
  const appJson = require(path.join(ROOT, 'app.json'));
  const lines = { production: environmentLines('production'), preview: environmentLines('preview') };
  return {
    appVersion: appJson.expo.version,
    branch: capture('git', ['branch', '--show-current']),
    hasTrackedChanges: Boolean(capture('git', ['status', '--porcelain', '--untracked-files=no'])),
    matchesOrigin: fetched && capture('git', ['rev-parse', 'HEAD']) === capture('git', ['rev-parse', 'origin/main']),
    environments: { production: environmentHost(lines.production), preview: environmentHost(lines.preview) },
    e2eFlag: { production: setsE2eFlag('production', lines.production), preview: setsE2eFlag('preview', lines.preview) }
  };
}

// Resolves to null when no person is at the keyboard.
function ask(question) {
  if (!process.stdin.isTTY) return Promise.resolve(null);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.on('close', () => resolve(null));
    rl.question(question, (answer) => {
      resolve(answer);
      rl.close();
    });
  });
}

const confirm = async (question) => /^y(es)?$/i.test((await ask(question))?.trim() ?? '');

function listEasBuilds(platform, version) {
  const output = capture('eas', [
    'build:list', '--platform', platform, '--status', 'finished', '--build-profile', 'production',
    '--app-version', version, '--limit', '50', '--json', '--non-interactive'
  ]);
  if (output === null) throw new Error('Could not list the EAS builds. Check that eas is installed and signed in: eas whoami');
  return JSON.parse(output);
}

const storeDeps = { env: process.env, root: ROOT, fetch, now: Date.now, listEasBuilds, ask, log: console.log };

function eas(args) {
  const result = spawnSync('eas', args, { cwd: ROOT, stdio: 'inherit' });
  if (result.error) throw new Error(`Could not run eas (${result.error.message}). Install it with: npm install -g eas-cli`);
  return result.status ?? 1;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.command === 'status') {
    eas(['build:list', '--limit', '5', '--non-interactive']);
    const code = eas(['submit:list', '--limit', '5', '--non-interactive']);
    await storeStatus(storeDeps);
    return code;
  }
  if (options.command === 'promote') return promote(options, storeDeps);

  const plan = planRelease(options, gatherContext());
  plan.summary.forEach((line) => console.log(line));
  plan.warnings.forEach((line) => console.log(`warning: ${line}`));
  plan.errors.forEach((line) => console.error(`error: ${line}`));
  if (plan.errors.length) return 1;
  if (options.command === 'preflight') {
    console.log('Preflight passed.');
    return 0;
  }

  plan.steps.forEach((args) => console.log(`$ eas ${args.join(' ')}`));
  if (options.dryRun) return 0;
  if (!options.yes && !(await confirm('Continue? [y/N] '))) {
    console.error('Cancelled (pass --yes to skip the prompt in non-interactive shells).');
    return 1;
  }

  for (const args of plan.steps) {
    const status = eas(args);
    if (status !== 0) return status;
  }
  if (options.build === 'production' && options.submit && !options.submitOnly) {
    console.log('Done. TestFlight processing takes ~10-30 min; Play testers must opt in. Check: npm run release -- status');
  }
  return 0;
}

main().then(
  (code) => process.exit(code || 0),
  (error) => {
    console.error(`error: ${error.message}\n\n${USAGE}`);
    process.exit(1);
  }
);
