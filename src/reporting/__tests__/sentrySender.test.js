import { allowedError, allowedLog, allowedMetric, loadSentrySender, senderFor, SENTRY_PARTS, sentryOptions } from '../sentrySender';

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.1.1' } } }));

// The real Sentry package, with a transport that keeps what would have left the phone.
function startSentry() {
  const Sentry = require('@sentry/react-native');
  const sent = [];
  Sentry.init({
    ...sentryOptions('https://key@o1.ingest.example.test/1'),
    transport: () => ({
      send: async (envelope) => {
        sent.push(JSON.parse(JSON.stringify(envelope)));
        return {};
      },
      flush: async () => true
    })
  });
  return { Sentry, sent, text: () => JSON.stringify(sent) };
}

// Every item of every envelope: [type, payload].
const items = (sent) => sent.flatMap(([, list]) => list).map(([header, payload]) => [header.type, payload]);

// A request the app itself makes, as its Supabase calls do, and the headers it left with.
async function appRequestHeaders() {
  const seen = [];
  const real = global.fetch;
  global.fetch = jest.fn(async (_url, init) => {
    seen.push(Object.keys(init?.headers ?? {}));
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({}) };
  });
  const xhrHeaders = [];
  const set = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (name) { xhrHeaders.push(name); };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function () {};
  try {
    await fetch('https://project.supabase.example.test/rest/v1/profiles', { headers: { apikey: 'k' } });
    const xhr = new XMLHttpRequest();
    xhr.open('GET', 'https://project.supabase.example.test/rest/v1/profiles');
    xhr.setRequestHeader('apikey', 'k');
  } finally {
    global.fetch = real;
    XMLHttpRequest.prototype.setRequestHeader = set;
    XMLHttpRequest.prototype.open = open;
  }
  return [...seen.flat(), ...xhrHeaders];
}

const SECRETS = ['Marie', 'marie@example.test', 'Bonjour mon ami', 'install-1234'];

describe('what the Sentry sender lets out', () => {
  let Sentry;
  let sent;
  let text;
  beforeAll(() => {
    ({ Sentry, sent, text } = startSentry());
    // Things a later change could set by mistake. None of it may leave.
    Sentry.setUser({ id: 'install-1234', email: 'marie@example.test', username: 'Marie' });
    Sentry.setTag('learner', 'Marie');
    Sentry.setExtra('answer', 'Bonjour mon ami');
    Sentry.addBreadcrumb({ message: 'Marie typed Bonjour mon ami' });
  });
  afterAll(() => Sentry.close());
  beforeEach(() => {
    sent.length = 0;
  });

  it('sends a count with the step, the outcome, the Language and the app version only', async () => {
    Sentry.metrics.count('story', 1, { attributes: { story: 'answer_saved', outcome: 'worked', language: 'cajun', answer: 'Bonjour mon ami' } });
    await Sentry.flush();

    const metric = sent.flatMap(([, items]) => items).flatMap(([, payload]) => payload.items ?? [])[0];
    // sentry.timestamp.sequence is a counter that Sentry adds after the filter, to keep lines in order.
    expect(Object.keys(metric.attributes).sort()).toEqual([
      'language', 'outcome', 'sentry.environment', 'sentry.release', 'sentry.sdk.name', 'sentry.sdk.version',
      'sentry.timestamp.sequence', 'story'
    ]);
    expect(metric.attributes['sentry.release'].value).toMatch(/^louisiana-languages@\d+\.\d+\.\d+$/);
    expect(Object.keys(metric).sort()).toEqual(['attributes', 'name', 'timestamp', 'trace_id', 'type', 'value']);
    expect(items(sent).map(([type]) => type)).toEqual(['trace_metric']);
    expect(metric).toMatchObject({ name: 'story', value: 1 });
    SECRETS.forEach((secret) => expect(text()).not.toContain(secret));
  });

  it('starts only the listed parts of Sentry, and adds no header to the app\'s own requests', async () => {
    const started = Sentry.getClient().getOptions().integrations.map((part) => part.name);
    expect(started.every((name) => SENTRY_PARTS.includes(name))).toBe(true);
    expect(started).toEqual(expect.arrayContaining(['ReactNativeErrorHandlers', 'RewriteFrames']));
    expect(sentryOptions('x')).not.toHaveProperty('tracesSampleRate');

    expect(await appRequestHeaders()).toEqual(['apikey', 'apikey']);
  });

  it('gives each report its own random id, so that nothing ties one launch\'s reports together', async () => {
    const sender = senderFor(Sentry);
    sender.count({ story: 'answer_saved', outcome: 'worked' });
    sender.count({ story: 'open_home', outcome: 'worked' });
    sender.log({ code: 'home_load_failed', level: 'warn' });
    sender.log({ code: 'card_ids_not_moved', level: 'warn' });
    Sentry.captureException(new TypeError('x'));
    await Sentry.flush();

    const ids = items(sent).flatMap(([, payload]) => payload.items ?? []).map((item) => item.trace_id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    // An error carries no trace at all, in its body or in the header of its envelope.
    expect(text()).toContain('TypeError');
    expect(sent.some(([header]) => header.trace)).toBe(false);
    expect(items(sent).filter(([type]) => type === 'event')[0][1].contexts.trace).toBeUndefined();
  });

  it('sends no count for a step or a name that is not on the list', async () => {
    Sentry.metrics.count('story', 1, { attributes: { story: 'Marie logged in', outcome: 'worked' } });
    Sentry.metrics.count('learner_name', 1, { attributes: { story: 'answer_saved', outcome: 'worked' } });
    Sentry.metrics.gauge('xp', 140);
    await Sentry.flush();

    expect(sent).toEqual([]);
  });

  it('sends a log line with its code and level only, and no free text', async () => {
    Sentry.logger.warn('home_load_failed', { learner: 'Marie' });
    Sentry.logger.warn('Home could not load for Marie');
    Sentry.logger.info('home_load_failed');
    await Sentry.flush();

    const lines = sent.flatMap(([, items]) => items).flatMap(([, payload]) => payload.items ?? []);
    expect(lines.map((line) => [line.body, line.level])).toEqual([['home_load_failed', 'warn']]);
    expect(Object.keys(lines[0]).sort()).toEqual(['attributes', 'body', 'level', 'severity_number', 'timestamp', 'trace_id']);
    expect(Object.keys(lines[0].attributes).sort()).toEqual([
      'sentry.environment', 'sentry.release', 'sentry.sdk.name', 'sentry.sdk.version', 'sentry.timestamp.sequence'
    ]);
    expect(items(sent).map(([type]) => type)).toEqual(['log']);
    SECRETS.forEach((secret) => expect(text()).not.toContain(secret));
  });

  it('sends an error with its type and code positions, without its message, user, tags or breadcrumbs', async () => {
    const named = new Error('x');
    named.name = 'Marie typed Bonjour mon ami';
    Sentry.captureException(named);
    Sentry.captureException(new TypeError('Marie typed Bonjour mon ami'));
    await Sentry.flush();

    const events = sent.flatMap(([, items]) => items).map(([, payload]) => payload).filter((payload) => payload.exception);
    expect(events.map((each) => each.exception.values[0].type)).toEqual(['Error', 'TypeError']);
    const event = events[1];
    expect(event.exception.values[0].type).toBe('TypeError');
    expect(event.exception.values[0].value).toBeUndefined();
    expect(Object.keys(event).sort()).toEqual(['contexts', 'environment', 'event_id', 'exception', 'level', 'release', 'sdk', 'timestamp']);
    expect(event.release).toMatch(/^louisiana-languages@/);
    expect(items(sent).map(([type]) => type)).toEqual(['event', 'event']);
    ['user', 'tags', 'extra', 'breadcrumbs', 'request', 'message', 'server_name'].forEach((key) => expect(event[key]).toBeUndefined());
    SECRETS.forEach((secret) => expect(text()).not.toContain(secret));
  });

  it('sends no message event, no session and no transaction', async () => {
    Sentry.captureMessage('Marie opened Home');
    Sentry.startSpan({ name: 'Marie lesson' }, () => {});
    await Sentry.flush();

    expect(sent).toEqual([]);
  });
});

describe('after a no', () => {
  it('drops what is still queued, and sends nothing', async () => {
    process.env.EXPO_PUBLIC_SENTRY_DSN = 'https://key@o1.ingest.example.test/1';
    const real = global.fetch;
    const calls = [];
    global.fetch = jest.fn(async (url) => {
      calls.push(String(url));
      return { ok: true, status: 200, headers: { get: () => null } };
    });
    try {
      const sender = await loadSentrySender();
      sender.count({ story: 'answer_saved', outcome: 'worked' });
      sender.log({ code: 'home_load_failed', level: 'warn' });
      await sender.close();
      await new Promise((resolve) => setTimeout(resolve, 50));
    } finally {
      global.fetch = real;
      delete process.env.EXPO_PUBLIC_SENTRY_DSN;
    }

    expect(calls).toEqual([]);
  });
});

describe('the filters, on their own', () => {
  it('build new objects from listed fields', () => {
    expect(allowedMetric({ name: 'story', type: 'counter', value: 99, attributes: { story: 'open_home', outcome: 'failed', 'user.id': 'x' } }))
      .toEqual({ name: 'story', type: 'counter', value: 1, attributes: { story: 'open_home', outcome: 'failed' } });
    expect(allowedLog({ level: 'warn', message: 'card_ids_not_moved', attributes: { 'user.id': 'x', 'sentry.release': 'app@1' } }))
      .toEqual({ level: 'warn', message: 'card_ids_not_moved', attributes: { 'sentry.release': 'app@1' } });
    expect(allowedLog({ level: 'warn', message: 'free text' })).toBeNull();
    expect(allowedError({ message: 'x' })).toBeNull();
    expect(allowedError(null)).toBeNull();
  });
});

describe('loading the sender', () => {
  const key = process.env.EXPO_PUBLIC_SENTRY_DSN;
  afterEach(() => {
    if (key === undefined) delete process.env.EXPO_PUBLIC_SENTRY_DSN;
    else process.env.EXPO_PUBLIC_SENTRY_DSN = key;
  });

  it('gives no sender, and does not load Sentry, when no key is set', async () => {
    delete process.env.EXPO_PUBLIC_SENTRY_DSN;
    let sender;
    let loaded;
    await jest.isolateModulesAsync(async () => {
      sender = await require('../sentrySender').loadSentrySender();
      loaded = Object.keys(require.cache ?? {}).some((path) => path.includes('@sentry/react-native'));
    });

    expect(sender).toBeNull();
    expect(loaded).toBe(false);
    expect(typeof loadSentrySender).toBe('function');
  });
});
