// Home reads the build's flags when it loads, so each case loads the app again. That needs a fresh
// testing library too, and its own cleanup hook can't be added inside a test. Loading takes seconds on a
// busy computer, hence the longer time limit.
const flags = { dev: global.__DEV__, e2e: process.env.EXPO_PUBLIC_E2E, skip: process.env.RNTL_SKIP_AUTO_CLEANUP };
const setEnv = (name, value) => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};

beforeEach(() => {
  jest.resetModules();
  jest.useFakeTimers();
  setEnv('RNTL_SKIP_AUTO_CLEANUP', 'true');
});

afterEach(() => {
  global.__DEV__ = flags.dev;
  setEnv('EXPO_PUBLIC_E2E', flags.e2e);
  setEnv('RNTL_SKIP_AUTO_CLEANUP', flags.skip);
  jest.useRealTimers();
});

it.each([
  ['a store build', { dev: false, e2e: undefined }, 0],
  ['a release build on the Dev project', { dev: false, e2e: '0' }, 0],
  ['the emulator test build', { dev: false, e2e: '1' }, 1],
  ['a development build', { dev: true, e2e: undefined }, 1]
])('ten taps on T-Boy in %s: %j opens %i Catalog navigator', async (_build, { dev, e2e }, shown) => {
  const testing = require('@testing-library/react-native');
  global.__DEV__ = dev;
  setEnv('EXPO_PUBLIC_E2E', e2e);
  const { openHome, settle } = require('../../test/playApp');

  await openHome();
  const { cleanup, fireEvent, screen } = testing;
  for (let tap = 0; tap < 10; tap += 1) fireEvent.press(screen.getByTestId('home-tboy'));
  await settle();
  expect(screen.queryAllByTestId('debug-catalog-modal')).toHaveLength(shown);
  cleanup();
}, 30000);
