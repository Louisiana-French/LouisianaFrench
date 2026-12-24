'use strict';

const { Buffer } = require('node:buffer');
const { generateKeyPairSync, verify } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PRIVATE = { type: 'pkcs8', format: 'pem' };
const apple = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const google = generateKeyPairSync('rsa', { modulusLength: 2048 });

/** A repository folder, and the two throwaway keys in a folder next to it. */
function makeWorkspace(notes = { 'en-US': 'Fixes.', 'fr-FR': 'Corrections.' }) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-promote-'));
  const root = path.join(home, 'repo');
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  write(path.join(root, 'app.json'), JSON.stringify({ expo: { version: '1.0.5', android: { package: 'com.example.app' } } }));
  write(path.join(root, 'eas.json'), JSON.stringify({ submit: { production: { ios: { ascAppId: '1' } } } }));
  for (const [locale, text] of Object.entries(notes)) write(path.join(root, 'release-notes', '1.0.5', `${locale}.txt`), text);
  const env = {
    ASC_KEY_PATH: write(path.join(home, 'apple.p8'), apple.privateKey.export(PRIVATE)),
    ASC_KEY_ID: 'KEY1',
    ASC_ISSUER_ID: 'issuer',
    PLAY_KEY_PATH: write(
      path.join(home, 'play.json'),
      JSON.stringify({ client_email: 'robot@example.com', private_key: google.privateKey.export(PRIVATE) })
    )
  };
  return { root, home, env, write };
}

const version = (id, versionString, state, extra = {}) => ({ id, versionString, state, releaseType: 'MANUAL', build: null, phased: null, ...extra });

/**
 * Stand-ins for App Store Connect and Google Play behind one `fetch`. They keep state, so a test can
 * run the command twice. `fail(method, urlPart, answer)` breaks the next matching request.
 */
function makeFakeStores() {
  const state = {
    versions: [version('v104', '1.0.4', 'READY_FOR_DISTRIBUTION', { build: 'b40' })],
    builds: [{ id: 'b42', version: '42', processingState: 'VALID', of: '1.0.5' }],
    locales: ['en-US', 'fr-FR'],
    whatsNew: {},
    submissions: [],
    tracks: {
      internal: [{ versionCodes: ['57'], status: 'completed', name: '1.0.5' }],
      production: [{ versionCodes: ['50'], status: 'completed', name: '1.0.4' }]
    },
    listings: ['en-US', 'fr-FR'],
    lifecycle: { 57: 'IN_REVIEW', 50: 'PUBLISHED' },
    edits: {}
  };
  const calls = [];
  const failures = [];
  const answer = (status, body) => ({ ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
  const refuse = (status, detail) => answer(status, { errors: [{ detail }], error: { message: detail } });
  let nextId = 1;

  function checkToken(headers, publicKey, options = {}) {
    const [head, claims, signature] = headers.split('.');
    return verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, ...options }, Buffer.from(signature, 'base64url'));
  }

  const versionResource = ({ id, versionString, state: appVersionState, releaseType, build, phased }) => ({
    type: 'appStoreVersions',
    id,
    attributes: { versionString, appVersionState, releaseType },
    relationships: {
      build: { data: build && { type: 'builds', id: build } },
      appStoreVersionPhasedRelease: { data: phased && { type: 'appStoreVersionPhasedReleases', id: phased } }
    }
  });
  const find = (id) => state.versions.find((entry) => entry.id === id);

  const APPLE = [
    ['GET', /^\/v1\/apps\/1\/appStoreVersions$/, () => ({
      data: state.versions.map(versionResource),
      included: [
        ...[...state.builds, { id: 'b40', version: '40' }].map(({ id, ...attributes }) => ({ type: 'builds', id, attributes })),
        ...state.versions.filter(({ phased }) => phased).map(({ phased }) => ({
          type: 'appStoreVersionPhasedReleases', id: phased, attributes: { phasedReleaseState: 'INACTIVE' }
        }))
      ]
    })],
    ['GET', /^\/v1\/builds$/, (_body, _id, query) => ({
      data: state.builds
        .filter((build) => query.get('filter[expired]') === 'false' && query.get('filter[preReleaseVersion.version]') === build.of)
        .map(({ id, version: number, processingState }) => ({ id, attributes: { version: number, processingState } }))
    })],
    ['GET', /^\/v1\/appStoreVersions\/(\w+)\/appStoreVersionLocalizations$/, (_body, id) => ({
      data: state.locales.map((locale) => ({ id: `${id}-${locale}`, attributes: { locale, whatsNew: state.whatsNew[`${id}-${locale}`] ?? null } }))
    })],
    ['PATCH', /^\/v1\/appStoreVersionLocalizations\/([\w-]+)$/, ({ data }, id) => {
      state.whatsNew[id] = data.attributes.whatsNew;
      return { data };
    }],
    ['POST', /^\/v1\/appStoreVersions$/, ({ data }) => {
      const created = version(`v${nextId++}`, data.attributes.versionString, 'PREPARE_FOR_SUBMISSION', {
        releaseType: data.attributes.releaseType, build: data.relationships.build.data.id
      });
      state.versions.unshift(created);
      return { data: versionResource(created) };
    }],
    ['PATCH', /^\/v1\/appStoreVersions\/(\w+)$/, ({ data }, id) => {
      Object.assign(find(id), { releaseType: data.attributes.releaseType, build: data.relationships.build.data.id });
      return { data: versionResource(find(id)) };
    }],
    ['POST', /^\/v1\/appStoreVersionPhasedReleases$/, ({ data }) => {
      find(data.relationships.appStoreVersion.data.id).phased = `p${nextId++}`;
      return { data };
    }],
    ['DELETE', /^\/v1\/appStoreVersionPhasedReleases\/(\w+)$/, (_body, id) => {
      state.versions.find(({ phased }) => phased === id).phased = null;
    }],
    ['GET', /^\/v1\/reviewSubmissions$/, () => ({ data: state.submissions.filter(({ submitted }) => !submitted).map(({ id }) => ({ id })) })],
    ['GET', /^\/v1\/reviewSubmissions\/(\w+)\/items$/, (_body, id) => ({
      data: state.submissions.find((entry) => entry.id === id).items.map((item) => ({
        relationships: item ? { appStoreVersion: { data: { type: 'appStoreVersions', id: item } } } : {}
      }))
    })],
    ['POST', /^\/v1\/reviewSubmissions$/, () => {
      state.submissions.push({ id: `s${nextId}`, items: [], submitted: false });
      return { data: { id: `s${nextId++}` } };
    }],
    ['POST', /^\/v1\/reviewSubmissionItems$/, ({ data }) => {
      const id = data.relationships.appStoreVersion.data.id;
      state.submissions.find((entry) => entry.id === data.relationships.reviewSubmission.data.id).items.push(id);
      find(id).state = 'READY_FOR_REVIEW';
      return { data };
    }],
    ['PATCH', /^\/v1\/reviewSubmissions\/(\w+)$/, (_body, id) => {
      const submission = state.submissions.find((entry) => entry.id === id);
      submission.submitted = true;
      submission.items.forEach((item) => (find(item).state = 'WAITING_FOR_REVIEW'));
      return { data: { attributes: { state: 'WAITING_FOR_REVIEW' } } };
    }]
  ];

  const APP = '^/androidpublisher/v3/applications/com\\.example\\.app/edits';
  const GOOGLE = [
    ['GET', /\/com\.example\.app\/tracks\/production\/releases$/, () => ({
      releases: state.tracks.production.map(({ versionCodes: [code] }) => ({
        releaseLifecycleState: `RELEASE_LIFECYCLE_STATE_${state.lifecycle[code]}`,
        activeArtifacts: [{ versionCode: Number(code) }]
      }))
    })],
    ['POST', new RegExp(`${APP}$`), () => {
      state.edits = { [`e${nextId}`]: structuredClone(state.tracks) };
      return { id: `e${nextId++}` };
    }],
    ['GET', new RegExp(`${APP}/(\\w+)/tracks$`), (_body, id) => ({
      tracks: Object.entries(state.edits[id]).map(([track, releases]) => ({ track, releases }))
    })],
    ['GET', new RegExp(`${APP}/(\\w+)/listings$`), () => ({ listings: state.listings.map((language) => ({ language })) })],
    ['PUT', new RegExp(`${APP}/(\\w+)/tracks/production$`), (body, id) => {
      const live = state.tracks.production.filter(({ status }) => status === 'completed');
      state.edits[id].production = body.releases[0].status === 'completed' ? body.releases : [...body.releases, ...live];
      return body;
    }],
    ['POST', new RegExp(`${APP}/(\\w+):validate$`), (_body, id) => ({ id })],
    ['POST', new RegExp(`${APP}/(\\w+):commit$`), (_body, id) => {
      state.tracks = state.edits[id];
      state.edits = {};
      return { id };
    }],
    ['DELETE', new RegExp(`${APP}/(\\w+)$`), (_body, id) => {
      delete state.edits[id];
    }]
  ];

  async function fetch(url, { method, headers, body }) {
    const { host, pathname, search, searchParams } = new URL(url);
    calls.push({ method, host, path: pathname, search, body });
    const broken = failures.findIndex((failure) => failure.method === method && url.includes(failure.urlPart));
    if (broken !== -1) {
      const [failure] = failures.splice(broken, 1);
      if (failure.after) await failure.after(state);
      if (failure.garbled) return { ok: true, status: 200, text: async () => '<html>' };
      if (!failure.status) throw new Error(`socket closed, headers were ${JSON.stringify(headers)}`);
      return refuse(failure.status, failure.detail);
    }
    if (host === 'oauth2.googleapis.com') {
      const assertion = new URLSearchParams(body).get('assertion');
      return checkToken(assertion, google.publicKey) ? answer(200, { access_token: 'play-token' }) : refuse(401, 'bad signature');
    }
    const token = headers.Authorization.slice('Bearer '.length);
    const isApple = host === 'api.appstoreconnect.apple.com';
    if (isApple ? !checkToken(token, apple.publicKey, { dsaEncoding: 'ieee-p1363' }) : token !== 'play-token') return refuse(401, 'bad token');
    for (const [verb, pattern, handle] of isApple ? APPLE : GOOGLE) {
      const match = method === verb && pathname.match(pattern);
      if (match) return answer(200, handle(body && JSON.parse(body), match[1], searchParams));
    }
    return refuse(404, `the fake has no ${method} ${pathname}`);
  }

  const fail = (method, urlPart, failure = {}) => failures.push({ method, urlPart, ...failure });
  // Google Play needs an edit even to read, so opening and dropping one is not a change.
  const changes = () =>
    calls.filter(({ method, host, path: route }) =>
      method !== 'GET' && host !== 'oauth2.googleapis.com' && !(method === 'POST' && route.endsWith('/edits')) && !(method === 'DELETE' && route.includes('/edits/'))
    );
  return { state, calls, changes, fail, fetch, version };
}

module.exports = { makeFakeStores, makeWorkspace };
