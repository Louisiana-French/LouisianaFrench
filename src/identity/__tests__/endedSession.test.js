// The real supabase-js: the app notices when the session ends without its own Sign out.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';

import { failure, installLinks, installSupabase, settle } from '../../test/fakeSupabaseServer';
import { openHome, textOf } from '../../test/playApp';
import { setupAppTests } from '../../test/setupAppTest';
import { createSupabaseIdentityConnector } from '../connector';

jest.mock('../../constants/accounts', () => ({ ACCOUNTS_RELEASED: true }));
jest.mock('expo-apple-authentication', () => ({
  ...jest.requireActual('expo-apple-authentication'), isAvailableAsync: async () => false, addRevokeListener: () => ({ remove() {} })
}));
jest.mock('expo-secure-store', () => require('../../test/fakeSupabaseServer').mockSecureStore());
setupAppTests();

const AFTER_THE_TOKEN = 3700 * 1000;
const BEFORE_ITS_END = 3540 * 1000;
let server;
beforeEach(() => { server = installSupabase(); });
afterEach(() => server.uninstall());

const sessionStored = async () => (await AsyncStorage.getAllKeys()).some((key) => key.endsWith('auth-token'));
const refuseToRenew = (code) => {
  server.override = (call) => (call.endsWith('?refresh_token') ? failure(400, code, code) : null);
};
const renewals = () => server.calls('?refresh_token').length;

async function signedIn() {
  const connector = createSupabaseIdentityConnector();
  await settle();
  const heard = [];
  connector.subscribe((identity) => heard.push(identity?.username ?? null));
  await act(async () => { await connector.account.signIn('ada@example.com', 'long-enough-1'); });
  expect(heard).toEqual(['Ada']);
  return {
    connector,
    now: async () => ({ stored: await sessionStored(), identity: (await connector.getIdentity())?.username ?? null, heard })
  };
}

it.each(['refresh_token_not_found', 'session_expired', 'user_banned'])(
  'tells its listeners once when the session cannot be renewed (%s)', async (code) => {
    const { now } = await signedIn();
    refuseToRenew(code);
    await settle(AFTER_THE_TOKEN);
    expect(renewals()).toBeGreaterThan(0);
    expect(await now()).toEqual({ stored: false, identity: null, heard: ['Ada', null] });
  }
);

it('tells its listeners once after the own Sign out, and again after the next sign-in', async () => {
  const { connector, now } = await signedIn();
  await act(async () => { await connector.account.signOut(); });
  expect(await now()).toEqual({ stored: false, identity: null, heard: ['Ada', null] });
  await act(async () => { await connector.account.signIn('ada@example.com', 'long-enough-1'); });
  expect(await now()).toEqual({ stored: true, identity: 'Ada', heard: ['Ada', null, 'Ada'] });
});

it.each([
  ['the session is renewed', () => {}, AFTER_THE_TOKEN],
  ['there is no network', () => {
    server.override = (call) => {
      if (call.endsWith('?refresh_token')) throw new TypeError('Network request failed');
      return null;
    };
  }, AFTER_THE_TOKEN],
  ['the renewal is refused while the session still works', () => refuseToRenew('refresh_token_not_found'), BEFORE_ITS_END]
])('keeps the learner signed in when %s', async (_name, prepare, wait) => {
  const { now } = await signedIn();
  prepare();
  await settle(wait);
  expect(renewals()).toBeGreaterThan(0);
  expect(await now()).toEqual({ stored: true, identity: 'Ada', heard: ['Ada'] });
});

it('the Home menu shows a guest again', async () => {
  installLinks();
  await openHome();
  fireEvent.press(screen.getByTestId('home-pelican'));
  fireEvent.press(screen.getByTestId('about-menu-account'));
  await settle();
  fireEvent.changeText(screen.getByTestId('account-email'), 'ada@example.com');
  fireEvent.changeText(screen.getByTestId('account-password'), 'long-enough-1');
  fireEvent.press(screen.getByTestId('account-submit'));
  await settle();
  fireEvent.press(screen.getByTestId('account-close'));
  fireEvent.press(screen.getByTestId('home-pelican'));
  expect(textOf('about-menu-account')).toContain('Ada');
  refuseToRenew('refresh_token_not_found');
  await settle(AFTER_THE_TOKEN);
  expect(textOf('about-menu-account')).toContain('Sign in or create one');
  expect(textOf('account-modal')).toBe('not shown');
});
