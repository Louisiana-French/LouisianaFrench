'use strict';

const { playTracks } = require('./config');
const { parsePrivateKey, readKeyFile, request, signToken } = require('./storeApi');

const BASE = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';

function parseServiceAccount(text) {
  let account;
  try {
    account = JSON.parse(text);
  } catch {
    account = {};
  }
  if (!account.client_email || !account.private_key) {
    throw new Error('The file that PLAY_KEY_PATH points at is not a Google service account key.');
  }
  return { email: account.client_email, privateKey: parsePrivateKey('PLAY_KEY_PATH', account.private_key) };
}

const newestCode = (release) => Math.max(...(release.versionCodes ?? []).map(Number));

/** Google Play, seen as one app's tracks. */
function openPlayStore({ env, root, fetch, now, packageName }) {
  const { email, privateKey } = parseServiceAccount(readKeyFile('PLAY_KEY_PATH', { env, root }));
  let token;

  async function signIn() {
    const issuedAt = Math.floor(now() / 1000);
    const claims = { iss: email, scope: SCOPE, aud: TOKEN_URL, iat: issuedAt, exp: issuedAt + 600 };
    const answer = await request(fetch, 'Google sign-in', 'POST', TOKEN_URL, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: signToken({ alg: 'RS256' }, claims, privateKey)
      }).toString()
    });
    return answer.access_token;
  }

  async function call(method, route, body) {
    token ??= await signIn();
    return request(fetch, 'Google Play', method, `${BASE}/${packageName}${route}`, {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body)
    });
  }

  // Play shows tracks only through an "edit", a private draft that reaches nobody until it is
  // committed. An edit that is not committed is thrown away here.
  async function withEdit(work) {
    const { id } = await call('POST', '/edits', {});
    let committed = false;
    const commit = async () => {
      // Without this, Google cancels a review that is already under way and starts a new one.
      await call('POST', `/edits/${id}:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`);
      committed = true;
    };
    try {
      return await work(`/edits/${id}`, commit);
    } finally {
      if (!committed) await call('DELETE', `/edits/${id}`).catch(() => {});
    }
  }

  async function listTracks(edit) {
    const { tracks = [] } = await call('GET', `${edit}/tracks`);
    return (name) =>
      tracks
        .filter(({ track }) => playTracks[name].includes(track))
        .flatMap(({ releases = [] }) => releases)
        .filter(({ versionCodes }) => versionCodes?.length)
        .map((release) => ({ ...release, code: newestCode(release) }))
        .sort((a, b) => b.code - a.code);
  }

  /** Everything the plan needs to know. Changes nothing. */
  function read(testTrack) {
    return withEdit(async (edit) => {
      const releasesOn = await listTracks(edit);
      const { listings = [] } = await call('GET', `${edit}/listings`);
      return {
        tested: releasesOn(testTrack).filter(({ status }) => status === 'completed' || status === 'inProgress'),
        production: releasesOn('production'),
        locales: listings.map(({ language }) => language)
      };
    });
  }

  /** Puts one release on the production track and publishes it. */
  function promote(release) {
    return withEdit(async (edit, commit) => {
      await call('PUT', `${edit}/tracks/production`, { track: 'production', releases: [release] });
      await call('POST', `${edit}:validate`);
      await commit();
      const share = release.status === 'completed' ? 'everyone' : `${Math.round(release.userFraction * 100)}% of learners`;
      return `sent to Google for ${share}`;
    });
  }

  function status() {
    return withEdit(async (edit) => {
      const releasesOn = await listTracks(edit);
      return Object.keys(playTracks).flatMap((name) =>
        releasesOn(name).map(({ code, name: title, status: state, userFraction }) => {
          const share = userFraction ? ` at ${Math.round(userFraction * 100)}%` : '';
          return `${name}: build ${code}${title ? ` (${title})` : ''}, ${state}${share}`;
        })
      );
    });
  }

  return { read, promote, status };
}

module.exports = { openPlayStore };
