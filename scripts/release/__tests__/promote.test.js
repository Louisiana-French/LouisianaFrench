const fs = require('node:fs');
const path = require('node:path');

const { parseArgs } = require('../plan');
const { promote, storeStatus } = require('../promote');
const { makeFakeStores, makeWorkspace } = require('../test/fakeStores');

const COMMIT = 'abc1234def';

function setup({ notes, eas, answer = '1.0.5', whileAsking = () => {} } = {}) {
  const workspace = makeWorkspace(notes);
  const stores = makeFakeStores();
  const lines = [];
  const questions = [];
  const easBuilds = {
    ios: [{ appBuildVersion: '42', gitCommitHash: COMMIT }],
    android: [{ appBuildVersion: '57', gitCommitHash: COMMIT }],
    ...eas
  };
  const deps = {
    ...workspace,
    fetch: stores.fetch,
    now: () => Date.UTC(2026, 11, 24),
    listEasBuilds: (platform) => easBuilds[platform],
    ask: async (question) => {
      questions.push(question);
      whileAsking(stores.state);
      return answer;
    },
    log: (line) => lines.push(line)
  };
  return {
    workspace, stores, questions, deps, easBuilds,
    run: (...flags) => promote(parseArgs(['promote', ...flags]), deps),
    output: () => lines.join('\n'),
    clear: () => lines.splice(0)
  };
}

describe('promote flags', () => {
  it('starts with a fifth of learners and lets Apple release after approval', () => {
    expect(parseArgs(['promote'])).toMatchObject({ platform: 'all', rollout: 20, appleRelease: 'auto' });
    expect(parseArgs(['promote', '--rollout', 'all']).rollout).toBe(100);
  });

  it.each([
    [['promote', '--yes'], /no --yes/],
    [['promote', '--rollout', '0'], /--rollout/],
    [['promote', '--rollout', 'half'], /--rollout/],
    [['promote', '--apple-release', 'later'], /--apple-release/],
    [['promote', '--build', 'preview'], /never builds/],
    [['promote', '--submit-only'], /never builds/],
    [['--rollout', '50'], /only works with the promote command/],
    [['preflight', '--version', '1.0.5'], /only works with the promote command/]
  ])('rejects %j', (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(message);
  });
});

describe('promote', () => {
  it('sends the tested builds to both stores after the version is typed', async () => {
    const { run, stores, questions, output } = setup();
    expect(await run()).toBe(0);

    expect(questions).toEqual(['Learners will get this. Type 1.0.5 to send it to the App Store and Play Store: ']);
    const [release] = stores.state.versions;
    expect(release).toMatchObject({ versionString: '1.0.5', build: 'b42', releaseType: 'AFTER_APPROVAL', state: 'WAITING_FOR_REVIEW' });
    expect(release.phased).toBeTruthy();
    expect(stores.state.whatsNew).toEqual({ [`${release.id}-en-US`]: 'Fixes.', [`${release.id}-fr-FR`]: 'Corrections.' });
    expect(stores.state.tracks.production[0]).toEqual({
      versionCodes: ['57'],
      status: 'inProgress',
      userFraction: 0.2,
      releaseNotes: [{ language: 'en-US', text: 'Fixes.' }, { language: 'fr-FR', text: 'Corrections.' }]
    });
    expect(stores.state.tracks.production[1].versionCodes).toEqual(['50']);
    expect(output()).toMatch(/App Store: build 42, commit abc1234/);
    expect(output()).toMatch(/Play Store: build 57, commit abc1234/);
    expect(output()).toMatch(/App Store: sent to Apple's review \(WAITING_FOR_REVIEW\)/);
    expect(output()).toMatch(/Play Store: sent to Google for 20% of learners/);
  });

  it('never uploads a build, and asks Google not to cancel a review in progress', async () => {
    const { run, stores } = setup();
    await run();
    expect(stores.calls.some(({ path: route }) => /upload|bundles|apks/.test(route))).toBe(false);
    expect(stores.calls.find(({ path: route }) => route.endsWith(':commit')).search).toBe('?changesInReviewBehavior=ERROR_IF_IN_REVIEW');
  });

  it('releases to everyone and holds Apple back when told to', async () => {
    const { run, stores } = setup();
    expect(await run('--rollout', 'all', '--apple-release', 'manual')).toBe(0);
    expect(stores.state.versions[0]).toMatchObject({ releaseType: 'MANUAL', phased: null });
    expect(stores.state.tracks.production).toEqual([expect.objectContaining({ versionCodes: ['57'], status: 'completed' })]);
    expect(stores.state.tracks.production[0]).not.toHaveProperty('userFraction');
  });

  it('touches one store only with --platform', async () => {
    const { run, stores } = setup();
    expect(await run('--platform', 'android')).toBe(0);
    expect(stores.calls.some(({ host }) => host.includes('apple'))).toBe(false);
  });

  it('fills in a version that already exists, and drops a phased release nobody asked for', async () => {
    const { run, stores } = setup();
    stores.state.versions.unshift(stores.version('v1', '1.0.5', 'PREPARE_FOR_SUBMISSION', { phased: 'p1' }));
    expect(await run('--platform', 'ios', '--rollout', 'all')).toBe(0);
    expect(stores.state.versions).toHaveLength(2);
    expect(stores.state.versions[0]).toMatchObject({ id: 'v1', build: 'b42', phased: null, releaseType: 'AFTER_APPROVAL', state: 'WAITING_FOR_REVIEW' });
  });
});

describe('promote changes nothing', () => {
  it.each([
    ['on a dry run', ['--dry-run'], '1.0.5', 0],
    ['when the answer is only yes', [], 'yes', 1],
    ['when no person is at the keyboard', [], null, 1]
  ])('%s', async (_name, flags, answer, code) => {
    const { run, stores } = setup({ answer });
    expect(await run(...flags)).toBe(code);
    expect(stores.changes()).toEqual([]);
    expect(stores.state.edits).toEqual({});
  });

  const other = (appBuildVersion, gitCommitHash = COMMIT) => [{ appBuildVersion, gitCommitHash }];
  it.each([
    ['the stores hold different commits', { eas: { android: other('57', 'fff') } }, () => {}, /different commits/],
    ['EAS does not know the iOS build', { eas: { ios: other('41') } }, () => {}, /no production build 42/],
    ['EAS does not know the Android build', { eas: { android: other('56') } }, () => {}, /internal track does not hold a build of 1\.0\.5/],
    ['EAS has no commit', { eas: { ios: other('42', null), android: other('57', null) } }, () => {}, /no commit/],
    ['a language has no notes', { notes: { 'en-US': 'Fixes.' } }, () => {}, /release-notes\/1\.0\.5\/fr-FR\.txt/],
    ['the notes are too long for Play', { notes: { 'en-US': 'a'.repeat(501), 'fr-FR': 'b' } }, () => {}, /501 characters; this store takes 500/],
    ['TestFlight has no build of the version', {}, (state) => (state.builds = []), /TestFlight has no build of 1\.0\.5/],
    ['TestFlight is still processing', {}, (state) => (state.builds[0].processingState = 'PROCESSING'), /not ready \(PROCESSING\)/],
    ['Apple turned the version down', {}, (state, version) => state.versions.unshift(version('v1', '1.0.5', 'REJECTED')), /Read Apple's message/],
    ['Apple already has another build', {}, (state, version) => state.versions.unshift(version('v1', '1.0.5', 'IN_REVIEW', { build: 'b40' })), /already went to Apple with build 40/],
    ['another version is open', {}, (state, version) => state.versions.unshift(version('v1', '1.0.6', 'PREPARE_FOR_SUBMISSION')), /1\.0\.6 is still open/],
    ['a draft submission holds something else', {}, (state) => state.submissions.push({ id: 's9', items: [null] }), /draft submission/],
    ['production has a newer build', {}, (state) => (state.tracks.production[0].versionCodes = ['58']), /newer build 58/],
    ['an older rollout is unfinished', {}, (state) => Object.assign(state.tracks.production[0], { status: 'inProgress', userFraction: 0.5 }), /Build 50 is still inProgress/],
    ['a rollout limited to some countries would go to everyone', { flags: ['--rollout', 'all'] }, (state) => state.tracks.production.push({ versionCodes: ['57'], status: 'inProgress', userFraction: 0.2, countryTargeting: { countries: ['US'] } }), /limited to some countries/],
    ['the build was halted', {}, (state) => state.tracks.production.push({ versionCodes: ['57'], status: 'halted', userFraction: 0.2 }), /halted/]
  ])('when %s', async (_name, options, change, message) => {
    const { run, stores, output, questions } = setup(options);
    change(stores.state, stores.version);
    expect(await run(...(options.flags ?? []))).toBe(1);
    expect(output()).toMatch(message);
    expect(questions).toEqual([]);
    expect(stores.changes()).toEqual([]);
  });
});

describe('promote again', () => {
  it('has nothing to do after a full run', async () => {
    const { run, stores, output, clear } = setup();
    await run();
    clear();
    const before = stores.changes().length;
    expect(await run()).toBe(0);
    expect(stores.changes()).toHaveLength(before);
    expect(output()).toMatch(/already sent \(WAITING_FOR_REVIEW\)/);
    expect(output()).toMatch(/already set to reach 20%/);
  });

  it('raises the Play rollout, keeps its notes, and never lowers it', async () => {
    const { run, stores, output } = setup();
    await run();
    // The build leaves the test track once production has it.
    stores.state.tracks.internal = [{ versionCodes: ['60'], status: 'completed', name: '1.0.6' }];
    expect(await run('--rollout', '10')).toBe(1);
    expect(output()).toMatch(/can only go up/);
    expect(await run('--rollout', '50')).toBe(0);
    expect(stores.state.tracks.production[0]).toMatchObject({ status: 'inProgress', userFraction: 0.5, releaseNotes: expect.any(Array) });
    expect(await run('--rollout', 'all')).toBe(0);
    expect(stores.state.tracks.production[0]).toMatchObject({ versionCodes: ['57'], status: 'completed' });
    expect(stores.state.tracks.production[0]).not.toHaveProperty('userFraction');
    expect(stores.state.tracks.production[0]).not.toHaveProperty('code');
  });

  it.each([
    ['POST', '/v1/appStoreVersions'],
    ['PATCH', '/v1/appStoreVersionLocalizations'],
    ['POST', '/v1/appStoreVersionPhasedReleases'],
    ['POST', '/v1/reviewSubmissionItems'],
    ['PATCH', '/v1/reviewSubmissions/']
  ])('leaves Play alone when Apple refuses %s %s, then finishes on the next run', async (method, route) => {
    const { run, stores, output } = setup();
    stores.fail(method, route, { status: 409, detail: 'Apple says no.' });
    expect(await run()).toBe(1);
    expect(output()).toMatch(/App Store: FAILED\. App Store Connect answered 409: Apple says no\./);
    expect(output()).toMatch(/Play Store: not started\. Nothing changed there\./);
    expect(stores.state.tracks.production).toHaveLength(1);

    expect(await run()).toBe(0);
    expect(stores.state.versions.filter(({ versionString }) => versionString === '1.0.5')).toHaveLength(1);
    expect(stores.state.submissions).toEqual([expect.objectContaining({ items: [stores.state.versions[0].id], submitted: true })]);
    expect(stores.state.tracks.production[0].versionCodes).toEqual(['57']);
  });

  it('says when only Google failed, drops its draft, and only retries Google', async () => {
    const { run, stores, output } = setup();
    stores.fail('POST', ':validate', { status: 403, detail: 'The caller does not have permission' });
    expect(await run()).toBe(1);
    expect(output()).toMatch(/App Store: sent to Apple's review/);
    expect(output()).toMatch(/Play Store: FAILED\. Google Play answered 403: The caller does not have permission/);
    expect(stores.state.edits).toEqual({});
    expect(await run()).toBe(0);
    expect(stores.state.submissions).toHaveLength(1);
  });

  it('sends a fix over a build that was halted', async () => {
    const { run, stores, output } = setup();
    stores.state.tracks.production.unshift({ versionCodes: ['56'], status: 'halted', userFraction: 0.2 });
    expect(await run('--platform', 'android')).toBe(0);
    expect(output()).toMatch(/Replaces build 56, which was halted/);
    expect(stores.state.tracks.production[0].versionCodes).toEqual(['57']);
  });

  it.each([
    ['was halted', (state) => (state.tracks.production[0].status = 'halted')],
    ['was raised', (state) => (state.tracks.production[0].userFraction = 0.9)],
    ['got a newer build', (state) => state.tracks.production.unshift({ versionCodes: ['60'], status: 'inProgress', userFraction: 0.1 })]
  ])('leaves production alone when it %s while the prompt was open', async (_name, change) => {
    let whileAsking = () => {};
    const { run, stores, output } = setup({ whileAsking: (state) => whileAsking(state) });
    await run();
    whileAsking = change;
    expect(await run('--rollout', '50')).toBe(1);
    expect(output()).toMatch(/Production changed after you saw the summary/);
    expect(stores.state.tracks.production.some(({ userFraction }) => userFraction === 0.5)).toBe(false);
  });

  it('names a newer test build that EAS does not know', async () => {
    const { run, stores, output } = setup();
    stores.state.tracks.internal.push({ versionCodes: ['58'], status: 'completed' });
    await run('--dry-run');
    expect(output()).toMatch(/build 57, commit[\s\S]*Skips build 58/);
  });

  it.each([
    ['gives no answer', {}, /Google Play did not answer\./],
    ['answers with something unreadable', { garbled: true }, /Google Play sent an answer that is not readable\./]
  ])('says it may have gone through when the store %s', async (_name, failure, message) => {
    const { run, stores, output } = setup();
    stores.fail('POST', ':commit', failure);
    expect(await run('--platform', 'android')).toBe(1);
    expect(output()).toMatch(message);
    expect(output()).toMatch(/It may still have gone through/);
  });
});

describe('store keys', () => {
  it.each(['ASC_KEY_PATH', 'ASC_KEY_ID', 'PLAY_KEY_PATH'])('stops before any request when %s is missing', async (name) => {
    const { run, deps, stores } = setup();
    delete deps.env[name];
    await expect(run()).rejects.toThrow(`${name} is not set`);
    expect(stores.calls).toEqual([]);
  });

  it('refuses a key inside the repository', async () => {
    const { run, deps, workspace } = setup();
    deps.env.PLAY_KEY_PATH = workspace.write(path.join(workspace.root, '..keys', 'play.json'), '{}');
    await expect(run()).rejects.toThrow(/points inside this repository/);
  });

  it.each(['ASC_KEY_PATH', 'PLAY_KEY_PATH'])('does not quote a broken file at %s', async (name) => {
    const { run, deps, workspace } = setup();
    deps.env[name] = workspace.write(path.join(workspace.home, 'broken'), 'SECRET-TEXT');
    const error = await run().catch((reason) => reason);
    expect(error.message).toContain(name);
    expect(error.message).not.toContain('SECRET');
  });

  it('never prints a key or a token, even when a request breaks', async () => {
    const { run, deps, stores, output } = setup();
    stores.fail('PATCH', '/v1/reviewSubmissions/');
    await run();
    await storeStatus(deps);
    stores.fail('GET', '/tracks');
    await storeStatus(deps);
    const keys = [fs.readFileSync(deps.env.ASC_KEY_PATH, 'utf8'), JSON.parse(fs.readFileSync(deps.env.PLAY_KEY_PATH, 'utf8')).private_key];
    for (const key of keys) expect(output()).not.toContain(key.split('\n')[1]);
    expect(output()).not.toMatch(/Bearer|play-token|eyJ/);
  });

  it('signs in with an individual Apple key, which has no issuer', async () => {
    const { run, deps, stores } = setup();
    delete deps.env.ASC_ISSUER_ID;
    expect(await run('--platform', 'ios')).toBe(0);
    expect(stores.state.versions[0].state).toBe('WAITING_FOR_REVIEW');
  });
});

describe('store status', () => {
  it('shows each store, and which key is missing', async () => {
    const { run, deps, stores, output, clear } = setup();
    await run();
    clear();
    await storeStatus(deps);
    expect(output()).toMatch(/1\.0\.5 \(build 42\): WAITING_FOR_REVIEW/);
    expect(output()).toMatch(/production: build 57, inProgress at 20%, in Google's review/);
    stores.fail('GET', '/tracks/production/releases', { status: 403, detail: 'no' });
    await storeStatus(deps);
    expect(output()).toMatch(/build 57, inProgress at 20%, Google's review not known/);
    clear();
    const before = stores.calls.length;
    await storeStatus({ ...deps, env: {} });
    expect(output()).toMatch(/ASC_KEY_PATH is not set[\s\S]*PLAY_KEY_PATH is not set/);
    expect(stores.calls).toHaveLength(before);
  });
});
