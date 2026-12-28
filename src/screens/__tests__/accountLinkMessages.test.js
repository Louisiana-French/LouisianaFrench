// The real supabase-js and Home: what a learner sees when a link from an account email does not work.
import { fireEvent, screen } from '@testing-library/react-native';

import { createSupabaseIdentityConnector } from '../../identity/connector';
import { installLinks, installSupabase, LINK, settle } from '../../test/fakeSupabaseServer';
import { openHome, textOf } from '../../test/playApp';
import { setupAppTests } from '../../test/setupAppTest';

jest.mock('../../constants/accounts', () => ({ ACCOUNTS_RELEASED: true }));
jest.mock('expo-secure-store', () => require('../../test/fakeSupabaseServer').mockSecureStore());
setupAppTests();

const EXPIRED = 'error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
const EXPIRED_TEXT = 'That link has expired or was used already.';
let server;
let links;
beforeEach(async () => {
  server = installSupabase();
  server.override = (call) => (call.endsWith('/resend') ? server.reply(200, {}) : null);
  links = installLinks();
  // An account link works only on the phone that asked for the email.
  await createSupabaseIdentityConnector().account.sendReset('ada@example.com');
  server.requests.length = 0;
  server.codes.set('good', server.user);
  await openHome();
});
afterEach(() => server.uninstall());

const accountWindow = () => textOf('account-modal');
async function askForANewLink() {
  fireEvent.changeText(screen.getByTestId('account-email'), 'ada@example.com');
  fireEvent.press(screen.getByTestId('account-send'));
  await settle();
}

it.each([
  ['after ?', `${LINK}?type=recovery&${EXPIRED}`],
  ['after #', `${LINK}?type=recovery#${EXPIRED}`],
  ['found out by its code', `${LINK}?type=recovery&code=used`]
])('an old reset link says so and offers a new one (%s)', async (_name, url) => {
  await links.open(url);
  expect(accountWindow()).toContain('Reset your password');
  expect(accountWindow()).toContain(EXPIRED_TEXT);
  await askForANewLink();
  expect(server.calls('/recover')).toHaveLength(1);
  expect(accountWindow()).toContain('Check your inbox');
});

it('an old confirm link says so and offers a new one', async () => {
  await links.open(`${LINK}?${EXPIRED}`);
  expect(accountWindow()).toContain('Confirm your email');
  expect(accountWindow()).toContain(EXPIRED_TEXT);
  await askForANewLink();
  expect(server.calls('/resend')[0].body).toMatchObject({ type: 'signup', email: 'ada@example.com' });
  expect(accountWindow()).toContain('We sent a link to ada@example.com.');
});

it('a confirm link made for another phone sends the learner to Sign in', async () => {
  await links.open(`${LINK}?type=signup&code=used`);
  expect(accountWindow()).toContain('Forgot password?');
  expect(accountWindow()).toContain(EXPIRED_TEXT);
});

it('an old confirm link shows the account of a learner who is signed in', async () => {
  await links.open(`${LINK}?type=signup&code=good`);
  fireEvent.press(screen.getByTestId('account-close'));
  await links.open(`${LINK}?type=signup&code=good`);
  await links.open(`${LINK}?${EXPIRED}`);
  expect(accountWindow()).toContain('Ada');
  expect(accountWindow()).not.toContain(EXPIRED_TEXT);
});

it('a reset link opened without network asks for a new email, and the new link works', async () => {
  server.override = (call) => { if (call.includes('pkce')) throw new TypeError('Network request failed'); return null; };
  await links.open(`${LINK}?type=recovery&code=good`);
  expect(accountWindow()).toContain('The network failed, and that link works only once.');
  server.override = null;
  await askForANewLink();
  server.codes.set('newer', server.user);
  await links.open(`${LINK}?type=recovery&code=newer`);
  expect(accountWindow()).toContain('Choose a new password');
});

it.each([
  ['Email', 'email', `${LINK}?code=good`],
  ['Google', 'google', `${LINK}?code=good`],
  ['Google', undefined, `${LINK}?code=good`],
  ['Email', undefined, `${LINK}?code=good&type=signup`]
])('says "Signed in with %s" when the account says %s', async (shown, provider, url) => {
  server.user = { ...server.user, app_metadata: { provider } };
  await links.open(url);
  expect(accountWindow()).toContain(`Signed in with ${shown}`);
});
