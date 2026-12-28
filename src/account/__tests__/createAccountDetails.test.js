// The real supabase-js, connector and Account window: what Create account keeps, sends and stops.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';

import { AccountModal } from '../../components/account/AccountModal';
import { createSupabaseIdentityConnector } from '../../identity/connector';
import { installSupabase, LINK, settle } from '../../test/fakeSupabaseServer';
import { textOf } from '../../test/playApp';
import { setupAppTests } from '../../test/setupAppTest';
import { useAccountMachine } from '../useAccountMachine';

jest.mock('expo-secure-store', () => require('../../test/fakeSupabaseServer').mockSecureStore());
setupAppTests();

let server;
let nameReply;
beforeEach(() => {
  nameReply = (name) => ({ ok: true, username: name });
  server = installSupabase();
  server.usernames = {};
  server.override = (call, body) => {
    if (call.endsWith('/signup')) server.user = { ...server.user, email: body.email, user_metadata: body.data ?? {} };
    if (call.endsWith('/rpc/set_username')) return server.reply(200, nameReply(body.proposed));
    return null;
  };
});
afterEach(() => server.uninstall());

function Account() {
  const [connector] = useState(() => createSupabaseIdentityConnector());
  const { view, dispatch } = useAccountMachine(connector.account, null);
  return <AccountModal visible view={view} dispatch={dispatch} accentColor="#2771CB" onClose={() => {}} />;
}

async function openAccount() {
  render(<Account />);
  await settle();
}

async function submit(fields) {
  for (const [testID, text] of Object.entries(fields)) fireEvent.changeText(screen.getByTestId(testID), text);
  fireEvent.press(screen.getByTestId('account-submit'));
  await settle();
}

async function create({ username = 'Ada_1', email = 'ada@example.com', password = 'long-enough-1' } = {}) {
  await openAccount();
  fireEvent.press(screen.getByTestId('account-create'));
  await submit({ 'account-username': username, 'account-email': email, 'account-password': password });
}

// Once the email is confirmed, for example on a computer.
async function signInLater() {
  fireEvent.press(screen.getByTestId('account-back'));
  await submit({ 'account-email': 'ada@example.com', 'account-password': 'long-enough-1' });
}

const named = () => server.calls('set_username').map(({ body }) => body.proposed);

describe('the username typed at Create account', () => {
  it('is set at the first sign-in after the email is confirmed', async () => {
    await create();
    expect(textOf('account-modal')).toContain('Confirm your email');
    expect(named()).toEqual([]);
    await signInLater();
    expect(named()).toEqual(['Ada_1']);
    expect(textOf('account-name')).toBe('Ada_1');
  });

  it('is asked for again, filled in, when someone took it meanwhile', async () => {
    await create();
    nameReply = () => ({ ok: false, reason: 'taken' });
    await signInLater();
    expect(textOf('account-modal')).toContain('Choose a username');
    expect(screen.getByTestId('account-username').props.value).toBe('Ada_1');
    expect(textOf('account-modal')).toContain('That username is taken.');
  });

  it.each([
    ['is set by the confirm link too', () => ({ ok: true, username: 'Ada_1' }), { identity: { username: 'Ada_1' } }],
    ['comes back from the confirm link when it was taken', () => ({ ok: false, reason: 'taken' }), {
      identity: { username: null }, usernameFailed: { reason: 'taken' }, requestedUsername: 'Ada_1'
    }]
  ])('%s', async (_name, reply, event) => {
    nameReply = reply;
    const { account } = createSupabaseIdentityConnector();
    await account.signUp('ada@example.com', 'long-enough-1', 'Ada_1');
    server.codes.set('confirm', server.user);
    expect(await account.consumeAuthUrl(`${LINK}?code=confirm&type=signup`)).toMatchObject({ type: 'opened', ...event });
    expect(named()).toEqual(['Ada_1']);
  });

  it('does not replace the username that the account has', async () => {
    await create();
    server.usernames = { u1: 'Ada_New' };
    await signInLater();
    expect(named()).toEqual([]);
    expect(textOf('account-name')).toBe('Ada_New');
  });

  it('is not set when the account could not be read', async () => {
    await create();
    const { override } = server;
    server.override = (call, body) => (call.includes('/profiles') ? server.reply(500, {}) : override(call, body));
    await signInLater();
    expect(named()).toEqual([]);
    expect(textOf('account-modal')).toContain('Signed in with Email');
  });

  it('is asked for from an empty field when it was left out', async () => {
    await create({ username: '' });
    expect(server.calls('/signup')[0].body.data).toEqual({});
    await signInLater();
    expect(named()).toEqual([]);
    expect(screen.getByTestId('account-username').props.value).toBe('');
  });
});

it('a space after the email is not sent or shown', async () => {
  await create({ email: 'ada@example.com ' });
  expect(server.calls('/signup')[0].body.email).toBe('ada@example.com');
  expect(textOf('account-modal')).toContain('We sent a link to ada@example.com.');
});

it.each([
  ['a short password', { password: 'abc1234' }, 'Use at least 8 characters.'],
  ['no password', { password: '' }, 'Use at least 8 characters.'],
  ['no email', { email: ' ' }, 'Enter your email.']
])('Create account with %s is stopped in the app', async (_name, fields, message) => {
  await create(fields);
  expect(textOf('account-modal')).toContain(message);
  expect(server.requests).toEqual([]);
});

it('an empty Sign in is stopped in the app, and a short password is sent', async () => {
  await openAccount();
  await submit({});
  expect(textOf('account-modal')).toContain('Enter your email.');
  await submit({ 'account-email': 'ada@example.com' });
  expect(textOf('account-modal')).toContain('Enter your password.');
  expect(server.requests).toEqual([]);
  await submit({ 'account-password': 'abc' });
  expect(server.calls('?password')[0].body).toMatchObject({ email: 'ada@example.com', password: 'abc' });
});
