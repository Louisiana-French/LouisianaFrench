'use strict';

const { isDeepStrictEqual } = require('node:util');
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

const REVIEW = {
  DRAFT: 'still a draft',
  NOT_SENT_FOR_REVIEW: 'not sent for review yet, send it in Play Console',
  IN_REVIEW: "in Google's review",
  APPROVED_NOT_PUBLISHED: 'approved, publish it in Play Console',
  NOT_APPROVED: "turned down in Google's review, see Play Console",
  PUBLISHED: "past Google's review"
};
const REVIEW_UNKNOWN = "Google's review not known, see Play Console";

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
    return request(fetch, 'Google Play', method, `${BASE}/${packageName}${route}`, {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body)
    });
  }

  // Play shows tracks only through an "edit", a private draft that reaches nobody until it is
  // committed. An edit that is not committed is thrown away here.
  async function withEdit(work) {
    // A new token each time: the last one can run out while the confirmation prompt is open.
    token = await signIn();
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

  /**
   * Puts one release on the production track and publishes it. `seen` is the production track the
   * person confirmed against: someone may have halted or raised a release while the prompt was open.
   */
  function promote(release, seen) {
    return withEdit(async (edit, commit) => {
      const releasesOn = await listTracks(edit);
      if (!isDeepStrictEqual(releasesOn('production'), seen)) {
        throw new Error('Production changed after you saw the summary. Run the command again to see it as it is now.');
      }
      await call('PUT', `${edit}/tracks/production`, { track: 'production', releases: [release] });
      await call('POST', `${edit}:validate`);
      await commit();
      const share = release.status === 'completed' ? 'everyone' : `${Math.round(release.userFraction * 100)}% of learners`;
      return `sent to Google for ${share}`;
    });
  }

  // The tracks say what a release is set to reach, not whether Google has let it through yet.
  async function reviewStates() {
    const { releases = [] } = await call('GET', '/tracks/production/releases');
    return Object.fromEntries(
      releases.flatMap(({ releaseLifecycleState = '', activeArtifacts = [] }) =>
        activeArtifacts.map(({ versionCode }) => [versionCode, REVIEW[releaseLifecycleState.replace('RELEASE_LIFECYCLE_STATE_', '')]])
      )
    );
  }

  function status() {
    return withEdit(async (edit) => {
      const releasesOn = await listTracks(edit);
      const reviews = await reviewStates().catch(() => ({}));
      return Object.keys(playTracks).flatMap((name) =>
        releasesOn(name).map(({ code, name: title, status: state, userFraction }) => {
          const review = name === 'production' ? `, ${reviews[code] ?? REVIEW_UNKNOWN}` : '';
          const share = userFraction ? ` at ${Math.round(userFraction * 100)}%` : '';
          return `${name}: build ${code}${title ? ` (${title})` : ''}, ${state}${share}${review}`;
        })
      );
    });
  }

  return { read, promote, status };
}

module.exports = { openPlayStore };
