'use strict';

const { notesLimit } = require('./config');
const { DRAFT, EDITABLE, NEEDS_A_PERSON } = require('./appStore');

const EVERYONE = 100;
const REVIEW_HINT = "For Google's review, see: npm run release -- status";

/** Matches store builds with the EAS record that says which version and commit they came from. */
function withCommits(builds, easBuilds) {
  return builds.flatMap((build) => {
    const eas = easBuilds.find(({ appBuildVersion }) => String(appBuildVersion) === String(build.number));
    return eas ? [{ ...build, commit: eas.gitCommitHash }] : [];
  });
}

function chooseIosBuild({ version, iosBuild }, store, easBuilds) {
  const uploaded = iosBuild ? store.builds.filter(({ number }) => number === iosBuild) : store.builds;
  if (!uploaded.length) return { error: `TestFlight has no build ${iosBuild ? `${iosBuild} ` : ''}of ${version}.` };
  const [newest] = uploaded;
  if (newest.state !== 'VALID') {
    return { error: `TestFlight build ${newest.number} is not ready (${newest.state}). Wait, or name another one with --ios-build.` };
  }
  const [build] = withCommits([newest], easBuilds);
  return build ? { build } : { error: `EAS lists no production build ${newest.number} of ${version} for iOS, so its commit is unknown.` };
}

function chooseAndroidBuild({ version, androidBuild, track }, store, easBuilds) {
  // A build can leave the test track once it is in production, so production counts as tested too.
  const onPlay = [...store.tested, ...store.production].map(({ code }) => ({ number: String(code) }));
  const [build] = withCommits(onPlay, easBuilds).filter(({ number }) => !androidBuild || number === androidBuild);
  if (build) {
    const newer = androidBuild ? [] : store.tested.filter(({ code }) => code > Number(build.number));
    return { build, skipped: newer.map(({ code }) => `Skips build ${code}: it is newer, but EAS does not list it as ${version}`) };
  }
  const wanted = androidBuild ? `build ${androidBuild} of ${version}` : `a build of ${version}`;
  const held = store.tested.map(({ code }) => code).join(', ') || 'nothing';
  return { error: `Play's ${track} track does not hold ${wanted} that EAS lists as a production build (it holds: ${held}).` };
}

function missingNotes(platform, locales, notes, dir) {
  return locales.flatMap((locale) => {
    const file = `${dir}/${locale}.txt`;
    const length = [...(notes[locale] ?? '')].length;
    if (!length) return [`Write "What's New" for ${locale} in ${file}.`];
    if (length > notesLimit[platform]) return [`${file} has ${length} characters; this store takes ${notesLimit[platform]}.`];
    return [];
  });
}

function planIos({ version, appleRelease, rollout }, store, build, { notes, notesDir }) {
  const { release, otherOpen, draft } = store;
  const wanted = { releaseType: appleRelease === 'manual' ? 'MANUAL' : 'AFTER_APPROVAL', phased: rollout !== EVERYONE };
  const stop = (error) => ({ errors: [error] });

  if (release && NEEDS_A_PERSON.includes(release.state)) {
    return stop(`${version} is ${release.state}. Read Apple's message and answer it in App Store Connect.`);
  }
  if (release && ![...EDITABLE, DRAFT].includes(release.state)) {
    if (release.build !== build.number) return stop(`${version} already went to Apple with build ${release.build}, not ${build.number}. If that is the one you mean, add --ios-build ${release.build}.`);
    return { errors: [], done: `already sent (${release.state}). Its release choices stay as they are` };
  }
  if (otherOpen) return stop(`Version ${otherOpen.version} is still open (${otherOpen.state}). Finish or delete it in App Store Connect first.`);
  if (draft?.versionIds.some((id) => id !== release?.id)) {
    return stop('A draft submission in App Store Connect holds something else. Send or empty it there first.');
  }
  const locales = store.notes.map(({ locale }) => locale);
  const errors = missingNotes('ios', locales, notes, notesDir);
  if (release?.state === DRAFT) {
    const same =
      release.build === build.number &&
      release.releaseType === wanted.releaseType &&
      Boolean(release.phased) === wanted.phased &&
      store.notes.every(({ locale, text }) => text === notes[locale]);
    if (!same) errors.push(`${version} is in a draft submission with other choices. Remove it from the draft in App Store Connect, then run this again.`);
  }
  return {
    errors,
    locales,
    action: { version, buildId: build.id, notes, ...wanted },
    says: [
      "Send to Apple's review",
      appleRelease === 'manual' ? 'After approval: waits for you to release it in App Store Connect' : 'After approval: Apple releases it by itself',
      wanted.phased ? 'Automatic updates: over 7 days (anyone can still update by hand)' : 'Automatic updates: everyone at once'
    ]
  };
}

function planAndroid({ rollout }, store, build, { notes, notesDir }) {
  const code = Number(build.number);
  const stop = (error) => ({ errors: [error] });
  const share = rollout === EVERYONE ? { status: 'completed' } : { status: 'inProgress', userFraction: rollout / 100 };
  const target = rollout === EVERYONE ? 'everyone' : `${rollout}% of learners`;
  const newer = store.production.find((release) => release.code > code);
  if (newer) return stop(`Production already has the newer build ${newer.code}.`);
  // A halted release may be replaced: that is how a fix for it goes out.
  const older = store.production.find((release) => release.code !== code && release.status !== 'completed');
  if (older && older.status !== 'halted') {
    return stop(`Build ${older.code} is still ${older.status} in production. To raise that one, add --android-build ${older.code}. Otherwise finish or remove it in Play Console first.`);
  }

  const current = store.production.find((release) => release.code === code);
  if (current?.status === 'halted') return stop(`Build ${code} was halted in production. Resume it in Play Console.`);
  if (current?.status === 'completed') return { errors: [], done: `already set to reach everyone. ${REVIEW_HINT}` };
  if (current?.status === 'inProgress') {
    const percent = Math.round(current.userFraction * 100);
    if (rollout === percent) return { errors: [], done: `already set to reach ${percent}%. ${REVIEW_HINT}` };
    if (rollout < percent) return stop(`Build ${code} already reaches ${percent}% of learners. A rollout can only go up.`);
    if (current.countryTargeting && rollout === EVERYONE) return stop(`Build ${code} is limited to some countries. Finish its rollout in Play Console.`);
    const { code: _code, userFraction: _fraction, ...kept } = current;
    return { errors: [], locales: [], action: { ...kept, ...share }, says: [`Raise the rollout from ${percent}% to ${target}`] };
  }
  const releaseNotes = store.locales.map((language) => ({ language, text: notes[language] }));
  return {
    errors: missingNotes('android', store.locales, notes, notesDir),
    locales: store.locales,
    action: { versionCodes: [build.number], releaseNotes, ...share },
    says: [`Release to ${target} in production, once Google approves it`, ...(older ? [`Replaces build ${older.code}, which was halted`] : [])]
  };
}

const STORES = {
  ios: { name: 'App Store', choose: chooseIosBuild, plan: planIos },
  android: { name: 'Play Store', choose: chooseAndroidBuild, plan: planAndroid }
};

/**
 * Decides what each store should do, from what the stores and EAS answered.
 * `ctx`: { stores: { ios, android }, easBuilds: { ios, android }, notes: { locale: text }, notesDir }.
 */
function planPromotion(options, ctx) {
  const steps = Object.keys(ctx.stores).map((platform) => {
    const { name, choose, plan } = STORES[platform];
    const { build, skipped, error } = choose(options, ctx.stores[platform], ctx.easBuilds[platform]);
    return { platform, name, build, skipped, ...(error ? { errors: [error] } : plan(options, ctx.stores[platform], build, ctx)) };
  });
  const errors = steps.flatMap((step) => step.errors.map((error) => `${step.name}: ${error}`));
  const commits = new Set(steps.filter(({ build }) => build).map(({ build }) => build.commit));
  if (commits.has(null) || commits.has(undefined)) errors.push('EAS has no commit for one of these builds.');
  if (commits.size > 1) {
    errors.push('The two stores would get builds of different commits. Send them one at a time with --platform ios and --platform android.');
  }
  return { steps, errors, pending: steps.filter(({ action, errors: own }) => action && !own.length) };
}

module.exports = { EVERYONE, planPromotion };
