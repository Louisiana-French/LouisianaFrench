// The real supabase-js and Home: a learner whose new password can't be saved can go back to studying.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { Modal } from 'react-native';

import { createSupabaseIdentityConnector } from '../../identity/connector';
import { failure, installLinks, installSupabase, LINK, settle } from '../../test/fakeSupabaseServer';
import { openHome, textOf } from '../../test/playApp';
import { setupAppTests } from '../../test/setupAppTest';

jest.mock('../../constants/accounts', () => ({ ACCOUNTS_RELEASED: true }));
jest.mock('expo-secure-store', () => require('../../test/fakeSupabaseServer').mockSecureStore());
setupAppTests();

let server;
beforeEach(() => { server = installSupabase(); });
afterEach(() => server.uninstall());

const accountWindow = () => textOf('account-modal');
const sessionStored = async () => (await AsyncStorage.getAllKeys()).some((key) => key.endsWith('auth-token'));

async function openResetLink() {
  const links = installLinks();
  await createSupabaseIdentityConnector().account.sendReset('ada@example.com');
  await openHome();
  server.codes.set('good', server.user);
  await links.open(`${LINK}?code=good&type=recovery`);
  expect(accountWindow()).toContain('Choose a new password');
  expect(screen.queryByText('Not now')).not.toBeOnTheScreen();
}

async function save(password) {
  fireEvent.changeText(screen.getByTestId('account-new-password'), password);
  fireEvent.press(screen.getByTestId('account-submit'));
  await settle();
}

async function pressBack() {
  fireEvent.press(screen.getByTestId('account-backdrop'));
  const modal = screen.UNSAFE_getAllByType(Modal).find((node) => node.props.visible);
  await act(async () => modal.props.onRequestClose());
  await settle();
}

const noNetwork = () => { throw new TypeError('Network request failed'); };

it.each([
  ['there is no network', noNetwork, noNetwork],
  ['it is the same password', () => failure(422, 'same_password', 'New password should be different from the old password.'), () => null]
])('Not now signs out on this phone and closes the window when %s', async (_name, answer, logout) => {
  await openResetLink();
  server.override = (call) => {
    if (call.startsWith('PUT')) return answer();
    return call.includes('/logout') ? logout() : null;
  };
  await save('long-enough-1');
  await pressBack();
  expect(accountWindow()).toContain('Choose a new password');
  expect(await sessionStored()).toBe(true);

  fireEvent.press(screen.getByText('Not now'));
  await settle();
  expect(accountWindow()).toBe('not shown');
  expect(await sessionStored()).toBe(false);
  fireEvent.press(screen.getByTestId('home-pelican'));
  expect(textOf('about-menu-account')).toContain('Sign in or create one');
  fireEvent.press(screen.getByTestId('about-menu-account'));
  await settle();
  expect(accountWindow()).toContain('Forgot password?');
});

it('Not now signs out within seconds when the network never answers', async () => {
  await openResetLink();
  server.override = (call) => (call.startsWith('PUT') || call.includes('/logout') ? new Promise(() => {}) : null);
  await save('long-enough-1');
  await settle(16000);
  fireEvent.press(screen.getByText('Not now'));
  await settle(12000);
  expect(await sessionStored()).toBe(false);
  fireEvent.press(screen.getByTestId('home-pelican'));
  expect(textOf('about-menu-account')).toContain('Sign in or create one');
  fireEvent.press(screen.getByTestId('about-menu-account'));
  await settle();
  expect(accountWindow()).toContain('Forgot password?');
});

it('the learner stays signed out when the account is read after Not now', async () => {
  server.override = (call) => {
    if (call.includes('/profiles')) return new Promise((resolve) => { setTimeout(() => resolve(server.reply(200, [{ username: 'Ada' }])), 3000); });
    return call.startsWith('PUT') ? failure(422, 'same_password', 'Same password.') : null;
  };
  await openResetLink();
  await save('long-enough-1');
  fireEvent.press(screen.getByText('Not now'));
  await settle(5000);
  fireEvent.press(screen.getByTestId('home-pelican'));
  expect(textOf('about-menu-account')).toContain('Sign in or create one');
});

it('a second try that works ends with Password saved', async () => {
  await openResetLink();
  server.override = (call) => (call.startsWith('PUT') ? failure(500, 'unexpected', 'Try later') : null);
  await save('long-enough-1');
  server.override = null;
  await save('long-enough-2');
  expect(accountWindow()).toContain('Password saved');
});
