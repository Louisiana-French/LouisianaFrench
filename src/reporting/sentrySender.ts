import Constants from 'expo-constants';

import { listedLog } from './logCodes';
import type { LoadSender, ReportSender } from './reporting';
import { listedCount } from './stories';

type Loose = Record<string, unknown>;
const record = (value: unknown): Loose => (value && typeof value === 'object' ? (value as Loose) : {});
const pick = (from: unknown, keys: string[]): Loose =>
  Object.fromEntries(keys.filter((key) => record(from)[key] !== undefined).map((key) => [key, record(from)[key]]));

// What Sentry itself adds to a count or a log line and may stay: the app version and its own name.
const SENTRY_OWN = ['sentry.release', 'sentry.environment', 'sentry.sdk.name', 'sentry.sdk.version'];

// Each of the three functions below builds a new object from listed fields only, so a field that
// Sentry adds in a later version is not sent until someone lists it here and in
// docs/privacy-and-data.md.

// Of an error's debug details, only source map entries stay, and of each only its id and the
// bundle's name.
const debugImages = (event: unknown): Loose[] => {
  const images = record(record(event).debug_meta).images;
  return (Array.isArray(images) ? images : [])
    .filter((image) => record(image).type === 'sourcemap' && /^[0-9a-f-]{32,36}$/i.test(String(record(image).debug_id)))
    .map((image) => ({
      type: 'sourcemap',
      debug_id: record(image).debug_id,
      // The bundle's name inside the app, never a path on a device.
      ...(/^app:\/\/\/[\w.-]+$/.test(String(record(image).code_file)) ? { code_file: record(image).code_file } : {})
    }));
};

// An error keeps its type and its positions in the app's code. Its message is dropped: a message
// can quote what the learner typed.
export function allowedError(event: unknown): Loose | null {
  const values = record(record(event).exception).values;
  // A message event is free text, also when Sentry attaches a made-up exception to it.
  if (record(event).message !== undefined || !Array.isArray(values) || !values.length) return null;
  if (values.some((value) => record(record(value).mechanism).synthetic)) return null;
  return {
    ...pick(event, ['event_id', 'timestamp', 'level', 'release', 'dist', 'environment']),
    // Sentry needs the platform to read the code positions. Of its own details, name and version only.
    platform: 'javascript',
    sdk: pick(record(event).sdk, ['name', 'version']),
    exception: {
      values: values.map((value) => ({
        // An error's name is code, but code can set it to anything: only a plain name is kept.
        type: /^[A-Za-z]{1,40}$/.test(String(record(value).type)) ? record(value).type : 'Error',
        mechanism: pick(record(value).mechanism, ['type', 'handled']),
        stacktrace: {
          frames: (Array.isArray(record(record(value).stacktrace).frames)
            ? (record(record(value).stacktrace).frames as unknown[])
            : []
          ).map((frame) => pick(frame, ['filename', 'function', 'lineno', 'colno', 'in_app']))
        }
      }))
    },
    // The bundle's Debug ID, which Sentry needs to turn code positions back into source lines.
    ...(debugImages(event).length ? { debug_meta: { images: debugImages(event) } } : {}),
    contexts: {
      os: pick(record(record(event).contexts).os, ['name', 'version']),
      device: pick(record(record(event).contexts).device, ['model']),
      app: pick(record(record(event).contexts).app, ['app_version'])
    }
  };
}

export function allowedMetric(metric: unknown): Loose | null {
  const attributes = record(record(metric).attributes);
  const count = listedCount(pick(attributes, ['story', 'outcome', 'language']));
  if (record(metric).name !== 'story' || !count) return null;
  return {
    ...pick(metric, ['name', 'type', 'unit', 'timestamp']),
    value: 1,
    attributes: { ...count, ...pick(attributes, SENTRY_OWN) }
  };
}

export function allowedLog(log: unknown): Loose | null {
  const line = listedLog(record(log).message, record(log).level);
  if (!line) return null;
  return {
    ...pick(log, ['severityNumber']),
    level: line.level,
    message: line.code,
    attributes: pick(record(log).attributes, SENTRY_OWN)
  };
}

// The only parts of Sentry that start. Everything else Sentry would start by default stays out:
// breadcrumbs (which wrap console, fetch and XHR), tracing (which adds Sentry headers to the app's
// own requests), device and Expo context, sessions.
export const SENTRY_PARTS = ['ReactNativeErrorHandlers', 'GlobalHandlers', 'InboundFilters', 'FunctionToString', 'Dedupe', 'RewriteFrames', 'DebugMeta'];

// Sentry stamps a trace id on every count and log line after the filters ran. Left alone it is
// the same for a whole launch and would tie one launch's reports together like a session. A new
// random id before each report means the id ties nothing together.
function freshTrace(): void {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Sentry = require('@sentry/react-native');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { generateTraceId } = require('@sentry/core');
  [Sentry.getCurrentScope(), Sentry.getIsolationScope()].forEach((scope) =>
    scope.setPropagationContext({ traceId: generateTraceId(), sampleRand: Math.random() })
  );
}
const withFreshTrace = (filter: (item: unknown) => Loose | null) => (item: unknown) => {
  freshTrace();
  return filter(item);
};

// Sentry's native part stays off, so there is no stored install id, no session, no app-hang report
// and no crash report from native code. No breadcrumbs, no console capture, no tracing: leaving
// tracesSampleRate out matters, because Sentry reads any number there, 0 too, as "tracing on".
export function sentryOptions(dsn: string): Loose {
  const version = Constants.expoConfig?.version;
  return {
    dsn,
    release: version ? `louisiana-languages@${version}` : undefined,
    enableNative: false,
    enableNativeCrashHandling: false,
    enableAppHangTracking: false,
    enableAutoSessionTracking: false,
    sendDefaultPii: false,
    sendClientReports: false,
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    integrations: (defaults: { name: string }[]) => defaults.filter((part) => SENTRY_PARTS.includes(part.name)),
    beforeSendTransaction: () => null,
    beforeSendSpan: () => null,
    enableLogs: true,
    enableAutoConsoleLogs: false,
    logsOrigin: 'js',
    beforeSend: allowedError,
    beforeSendMetric: withFreshTrace(allowedMetric),
    beforeSendLog: withFreshTrace(allowedLog)
  };
}

// What reporting.ts talks to. Sentry reads a log line's trace id before the filter runs, so the
// id is also renewed here, before each report.
export function senderFor(Sentry: any): ReportSender {
  return {
    close: async () => {
      // A no stops sending at once: what is still queued is dropped, not flushed.
      const options = Sentry.getClient()?.getOptions();
      if (options) options.enabled = false;
      await Sentry.close();
    },
    count: (count) => {
      freshTrace();
      Sentry.metrics.count('story', 1, { attributes: { ...count } });
    },
    log: (line) => {
      freshTrace();
      Sentry.logger[line.level](line.code);
    }
  };
}

// The sender for app health reports. reporting.ts calls this only after the learner said yes, and
// Sentry's code is first loaded here. With no key set, there is no sender and nothing is sent.
export const loadSentrySender: LoadSender = async () => {
  const dsn = process.env.EXPO_PUBLIC_SENTRY_DSN;
  if (!dsn) return null;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Sentry = require('@sentry/react-native');
  Sentry.init(sentryOptions(dsn));
  return senderFor(Sentry);
};
