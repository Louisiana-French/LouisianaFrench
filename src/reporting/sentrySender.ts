import { listedLog } from './logCodes';
import type { LoadSender } from './reporting';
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

// An error keeps its type and its positions in the app's code. Its message is dropped: a message
// can quote what the learner typed.
export function allowedError(event: unknown): Loose | null {
  const values = record(record(event).exception).values;
  // A message event is free text, also when Sentry attaches a made-up exception to it.
  if (record(event).message !== undefined || !Array.isArray(values) || !values.length) return null;
  if (values.some((value) => record(record(value).mechanism).synthetic)) return null;
  return {
    ...pick(event, ['event_id', 'timestamp', 'platform', 'level', 'release', 'dist', 'environment', 'sdk']),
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

// No install number: the native part of Sentry stays off, so there is no stored id, no session
// and no crash report from native code. No breadcrumbs, no console capture, no tracing.
export function sentryOptions(dsn: string): Loose {
  return {
    dsn,
    enableNative: false,
    enableNativeCrashHandling: false,
    enableAppHangTracking: false,
    enableAutoSessionTracking: false,
    sendDefaultPii: false,
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    tracesSampleRate: 0,
    beforeSendTransaction: () => null,
    enableLogs: true,
    enableAutoConsoleLogs: false,
    logsOrigin: 'js',
    beforeSend: allowedError,
    beforeSendMetric: allowedMetric,
    beforeSendLog: allowedLog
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
  return {
    close: async () => {
      await Sentry.close();
    },
    count: (count) => Sentry.metrics.count('story', 1, { attributes: { ...count } }),
    log: (line) => Sentry.logger[line.level](line.code)
  };
};
