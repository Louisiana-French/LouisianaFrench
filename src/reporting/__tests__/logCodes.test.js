import AsyncStorage from '@react-native-async-storage/async-storage';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { LOG_CODES, listedLog } from '../logCodes';

// Each test is its own launch.
function launch() {
  let reporting;
  let warn;
  jest.isolateModules(() => {
    reporting = require('../reporting');
    ({ warn } = require('../../utils/warn'));
  });
  const sender = { close: jest.fn(async () => {}), count: jest.fn(), log: jest.fn() };
  return { reporting, warn, sender, start: () => reporting.startReporting(async () => sender) };
}

let consoleWarn;
beforeEach(async () => {
  consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  await AsyncStorage.clear();
});
afterEach(() => consoleWarn.mockRestore());

describe('coded log lines', () => {
  it('send the code and the level, and nothing of the message or the error', async () => {
    await AsyncStorage.setItem('lf_reports_choice', 'yes');
    const { warn, sender, start } = launch();
    await start();

    warn('Home could not load for Marie', 'home_load_failed')(new Error('secret answer'));

    expect(sender.log.mock.calls).toEqual([[{ code: 'home_load_failed', level: 'warn' }]]);
    expect(consoleWarn).toHaveBeenCalledWith('Home could not load for Marie', expect.any(Error));
  });

  it('drop a code or a level that is not on the list', async () => {
    await AsyncStorage.setItem('lf_reports_choice', 'yes');
    const { reporting, sender, start } = launch();
    await start();

    expect(reporting.logCode('Marie said bonjour')).toBe(false);
    expect(reporting.logCode('home_load_failed', 'Marie')).toBe(false);
    expect(reporting.logCode({ code: 'home_load_failed' })).toBe(false);
    expect(reporting.logCode('home_load_failed', 'error')).toBe(true);

    expect(sender.log.mock.calls).toEqual([[{ code: 'home_load_failed', level: 'error' }]]);
    expect(listedLog('home_load_failed', 'warn')).toEqual({ code: 'home_load_failed', level: 'warn' });
  });

  it.each([null, 'no'])('send nothing when the stored answer is %s, and still warn on the device', async (answer) => {
    if (answer) await AsyncStorage.setItem('lf_reports_choice', answer);
    const { warn, reporting, sender, start } = launch();

    warn('Card ids could not be moved yet', 'card_ids_not_moved')(new Error('disk'));
    await start();
    reporting.logCode('home_load_failed');

    expect(sender.log).not.toHaveBeenCalled();
    expect(consoleWarn).toHaveBeenCalledTimes(1);
  });

  it('made before the launch read wait for it and go out after a stored yes', async () => {
    await AsyncStorage.setItem('lf_reports_choice', 'yes');
    const { warn, sender, start } = launch();

    warn('Card ids could not be moved yet', 'card_ids_not_moved')(new Error('disk'));
    await start();

    expect(sender.log.mock.calls).toEqual([[{ code: 'card_ids_not_moved', level: 'warn' }]]);
  });

  it('held at launch are dropped by an answer given before the launch read ends', async () => {
    const { warn, reporting, sender, start } = launch();

    warn('Card ids could not be moved yet', 'card_ids_not_moved')(new Error('disk'));
    const yes = reporting.setReportsChoice('yes');
    await start();
    await yes;

    expect(sender.log).not.toHaveBeenCalled();
    expect(reporting.logCode('home_load_failed')).toBe(true);
  });

  it('stop at once after a no', async () => {
    await AsyncStorage.setItem('lf_reports_choice', 'yes');
    const { reporting, sender, start } = launch();
    await start();

    await reporting.setReportsChoice('no');

    expect(reporting.logCode('home_load_failed')).toBe(false);
    expect(sender.log).not.toHaveBeenCalled();
  });

  it('do not stop a sender that takes no log lines', async () => {
    await AsyncStorage.setItem('lf_reports_choice', 'yes');
    const { reporting } = launch();
    await reporting.startReporting(async () => ({ close: async () => {}, count: () => {} }));

    expect(reporting.logCode('home_load_failed')).toBe(true);
  });
});

describe('the codes used in the app', () => {
  const files = (dir) => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === '__tests__' || name === 'test') return [];
    return statSync(path).isDirectory() ? files(path) : /\.(js|ts|tsx)$/.test(name) ? [path] : [];
  });
  const root = join(__dirname, '..', '..', '..');
  const sources = [...files(join(root, 'src')), join(root, 'App.js')].map((path) => [path, readFileSync(path, 'utf8')]);

  it('are all on the list, every listed code is used, and every warn() gives a code', () => {
    const used = new Set();
    const uncoded = [];
    for (const [path, source] of sources) {
      // warn.js holds only an example in a comment.
      if (path.endsWith(join('utils', 'warn.js'))) continue;
      for (const [, code] of source.matchAll(/logCode\('([a-z_]+)'/g)) used.add(code);
      for (const [call, code] of source.matchAll(/\bwarn\('[^']*'(?:, '([a-z_]+)')?\)/g)) {
        if (code) used.add(code);
        else if (!path.endsWith('audioPlayer.js')) uncoded.push(`${path}: ${call}`);
      }
    }

    // The patterns above read one shape of call. Any other shape, such as double quotes or a call
    // over two lines, would be skipped without notice, so every call must be of that shape.
    for (const [path, source] of sources) {
      if (path.endsWith(join('utils', 'warn.js')) || path.endsWith('audioPlayer.js') || path.endsWith('reporting.ts')) continue;
      expect([path, (source.match(/(?<!\.)\bwarn\(/g) ?? []).length]).toEqual([path, (source.match(/\bwarn\('[^']*'(?:, '[a-z_]+')?\)/g) ?? []).length]);
      expect([path, (source.match(/\blogCode\(/g) ?? []).length]).toEqual([path, (source.match(/\blogCode\('[a-z_]+'/g) ?? []).length]);
    }
    expect(uncoded).toEqual([]);
    expect([...used].sort()).toEqual([...LOG_CODES].sort());
  });
});
