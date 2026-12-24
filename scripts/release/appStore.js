'use strict';

const { parsePrivateKey, readKeyFile, request, signToken } = require('./storeApi');

const BASE = 'https://api.appstoreconnect.apple.com';
const EDITABLE = ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED'];
const DRAFT = 'READY_FOR_REVIEW';
const NEEDS_A_PERSON = ['REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY'];
const FINISHED = ['READY_FOR_DISTRIBUTION', 'REPLACED_WITH_NEW_VERSION'];

const ref = (type, id) => ({ data: { type, id } });

/** App Store Connect, seen as one app's iOS versions. `appId` is the `ascAppId` in eas.json. */
function openAppStore({ env, root, fetch, now, appId }) {
  const privateKey = parsePrivateKey('ASC_KEY_PATH', readKeyFile('ASC_KEY_PATH', { env, root }));
  if (!env.ASC_KEY_ID) throw new Error('ASC_KEY_ID is not set. See "Release to everyone" in docs/releasing.md.');
  // A team key names its issuer. An individual key has none and says "user" instead.
  const owner = env.ASC_ISSUER_ID ? { iss: env.ASC_ISSUER_ID } : { sub: 'user' };

  function call(method, route, { query, data } = {}) {
    const issuedAt = Math.floor(now() / 1000);
    const claims = { ...owner, iat: issuedAt, exp: issuedAt + 300, aud: 'appstoreconnect-v1' };
    const token = signToken({ alg: 'ES256', kid: env.ASC_KEY_ID }, claims, privateKey);
    const url = `${BASE}${route}${query ? `?${new URLSearchParams(query)}` : ''}`;
    return request(fetch, 'App Store Connect', method, url, {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: data && JSON.stringify({ data })
    });
  }

  async function listVersions() {
    const { data, included = [] } = await call('GET', `/v1/apps/${appId}/appStoreVersions`, {
      query: { 'filter[platform]': 'IOS', include: 'build,appStoreVersionPhasedRelease', limit: '200' }
    });
    const find = (link) => included.find(({ type, id }) => type === link?.data?.type && id === link?.data?.id);
    return data.map(({ id, attributes, relationships }) => {
      const phased = find(relationships?.appStoreVersionPhasedRelease);
      return {
        id,
        version: attributes.versionString,
        state: attributes.appVersionState,
        releaseType: attributes.releaseType,
        build: find(relationships?.build)?.attributes.version ?? null,
        phased: phased ? { id: phased.id, state: phased.attributes?.phasedReleaseState, day: phased.attributes?.currentDayNumber } : null
      };
    });
  }

  async function listNotes(versionId) {
    const { data } = await call('GET', `/v1/appStoreVersions/${versionId}/appStoreVersionLocalizations`, { query: { limit: '200' } });
    return data.map(({ id, attributes }) => ({ id, locale: attributes.locale, text: attributes.whatsNew ?? '' }));
  }

  async function findDraft() {
    const { data } = await call('GET', '/v1/reviewSubmissions', {
      query: { 'filter[app]': appId, 'filter[platform]': 'IOS', 'filter[state]': DRAFT }
    });
    if (!data.length) return null;
    const items = await call('GET', `/v1/reviewSubmissions/${data[0].id}/items`, { query: { include: 'appStoreVersion', limit: '200' } });
    return { id: data[0].id, versionIds: items.data.map((item) => item.relationships?.appStoreVersion?.data?.id ?? null) };
  }

  /** Everything the plan needs to know about one version. Reads only. */
  async function read(version) {
    const versions = await listVersions();
    const release = versions.find((entry) => entry.version === version) ?? null;
    const live = versions.find(({ state }) => state === 'READY_FOR_DISTRIBUTION') ?? null;
    const builds = await call('GET', '/v1/builds', {
      query: {
        'filter[app]': appId,
        'filter[preReleaseVersion.version]': version,
        'filter[preReleaseVersion.platform]': 'IOS',
        'filter[expired]': 'false',
        sort: '-uploadedDate',
        limit: '200'
      }
    });
    const notesFrom = release ?? live;
    return {
      release,
      otherOpen: versions.find((entry) => entry !== release && !FINISHED.includes(entry.state)) ?? null,
      builds: builds.data.map(({ id, attributes }) => ({ id, number: attributes.version, state: attributes.processingState })),
      notes: notesFrom ? await listNotes(notesFrom.id) : [],
      draft: await findDraft()
    };
  }

  /** Puts a tested build on its App Store version and sends that version to Apple's review. */
  async function submit({ version, buildId, releaseType, phased, notes }, { release, draft }, say) {
    let id = release?.id;
    if (!id) {
      const created = await call('POST', '/v1/appStoreVersions', {
        data: {
          type: 'appStoreVersions',
          attributes: { platform: 'IOS', versionString: version, releaseType },
          relationships: { app: ref('apps', appId), build: ref('builds', buildId) }
        }
      });
      id = created.data.id;
      say(`created version ${version}`);
    } else if (release.state !== DRAFT) {
      await call('PATCH', `/v1/appStoreVersions/${id}`, {
        data: {
          type: 'appStoreVersions',
          id,
          attributes: { releaseType, ...(release.releaseType === 'SCHEDULED' && { earliestReleaseDate: null }) },
          relationships: { build: ref('builds', buildId) }
        }
      });
      say(`put the build on version ${version}`);
    }

    if (release?.state !== DRAFT) {
      for (const { id: noteId, locale } of await listNotes(id)) {
        if (!notes[locale]) throw new Error(`App Store Connect added the language ${locale}, which has no notes file.`);
        await call('PATCH', `/v1/appStoreVersionLocalizations/${noteId}`, {
          data: { type: 'appStoreVersionLocalizations', id: noteId, attributes: { whatsNew: notes[locale] } }
        });
      }
      if (phased && !release?.phased) {
        await call('POST', '/v1/appStoreVersionPhasedReleases', {
          data: {
            type: 'appStoreVersionPhasedReleases',
            attributes: { phasedReleaseState: 'INACTIVE' },
            relationships: { appStoreVersion: ref('appStoreVersions', id) }
          }
        });
      } else if (!phased && release?.phased) {
        await call('DELETE', `/v1/appStoreVersionPhasedReleases/${release.phased.id}`);
      }
      say('set the notes and the release choices');
    }

    let submissionId = draft?.id;
    if (!submissionId) {
      const created = await call('POST', '/v1/reviewSubmissions', {
        data: { type: 'reviewSubmissions', attributes: { platform: 'IOS' }, relationships: { app: ref('apps', appId) } }
      });
      submissionId = created.data.id;
    }
    if (!draft?.versionIds.includes(id)) {
      await call('POST', '/v1/reviewSubmissionItems', {
        data: {
          type: 'reviewSubmissionItems',
          relationships: { reviewSubmission: ref('reviewSubmissions', submissionId), appStoreVersion: ref('appStoreVersions', id) }
        }
      });
    }
    const sent = await call('PATCH', `/v1/reviewSubmissions/${submissionId}`, {
      data: { type: 'reviewSubmissions', id: submissionId, attributes: { submitted: true } }
    });
    return `sent to Apple's review (${sent.data.attributes.state})`;
  }

  async function status() {
    const open = (await listVersions()).filter(({ state }) => state !== 'REPLACED_WITH_NEW_VERSION');
    return open.map(({ version, build, state, phased }) => {
      const day = phased?.state === 'ACTIVE' ? `, phased release day ${phased.day} of 7` : '';
      return `${version} (build ${build ?? 'not chosen'}): ${state}${day}`;
    });
  }

  return { read, submit, status };
}

module.exports = { DRAFT, EDITABLE, NEEDS_A_PERSON, openAppStore };
