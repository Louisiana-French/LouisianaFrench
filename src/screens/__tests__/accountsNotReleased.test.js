// The real supabase-js client, with a small server behind `fetch`.
import { fireEvent, screen } from '@testing-library/react-native';
import { createSupabaseIdentityConnector } from '../../identity/connector';
import { openHome, textOf } from '../../test/playApp';
import { installLinks, installSupabase, LINK, settle } from '../../test/fakeSupabaseServer';
import { setupAppTests } from '../../test/setupAppTest';

let mockReleased = false;
jest.mock('../../constants/accounts', () => ({
  get ACCOUNTS_RELEASED() { return mockReleased; }
}));
jest.mock('expo-secure-store', () => require('../../test/fakeSupabaseServer').mockSecureStore());
setupAppTests();

let server;
beforeEach(() => {
  mockReleased = false;
  server = installSupabase();
});
afterEach(() => server.uninstall());

const accountWindow = () => textOf('account-modal');

// A session left on the phone by an earlier build, about to run out: a client that starts renews it.
async function leaveOldSession() {
  server.expiresIn = 1;
  const { account } = createSupabaseIdentityConnector();
  await account.signIn('ada@example.com', 'long-enough-1');
  await settle();
  jest.clearAllTimers(); // That build is closed.
  server.requests.length = 0;
}

it('Account is on in the code', () => {
  expect(jest.requireActual('../../constants/accounts').ACCOUNTS_RELEASED).toBe(true);
});

describe('with Account switched off', () => {
  it('Home has no Account row and no way to the leaderboard', async () => {
    await openHome();
    expect(screen.getByTestId('home-hub-control')).toBeOnTheScreen();
    expect(screen.queryByTestId('home-leaderboard-control')).toBeNull();
    fireEvent.press(screen.getByTestId('home-pelican'));
    expect(screen.getByTestId('about-menu-support')).toBeOnTheScreen();
    expect(screen.queryByTestId('about-menu-account')).toBeNull();
  });

  it.each([
    ['a sign-in link', `${LINK}?code=x`],
    ['a reset link', `${LINK}?code=x&type=recovery`]
  ])('starting the app with %s shows Home only and calls no server', async (_name, url) => {
    installLinks(url);
    await openHome();
    expect(accountWindow()).toBe('not shown');
    expect(server.requests).toEqual([]);
  });

  it('a link that arrives while the app runs changes nothing', async () => {
    const links = installLinks();
    await openHome();
    await links.open(`${LINK}?code=x`);
    expect(accountWindow()).toBe('not shown');
    expect(server.requests).toEqual([]);
  });

  it('a session from an earlier build is not used', async () => {
    await leaveOldSession();
    installLinks();
    await openHome();
    await settle();
    expect(server.requests).toEqual([]);
  });
});

describe('Account is released', () => {
  it('a link opens the Account window', async () => {
    mockReleased = true;
    installLinks(`${LINK}?code=x`);
    await openHome();
    expect(accountWindow()).toContain('Sign in');
  });

  it('a session from an earlier build is renewed', async () => {
    mockReleased = true;
    await leaveOldSession();
    installLinks();
    await openHome();
    await settle();
    expect(server.calls('refresh_token').length).toBeGreaterThan(0);
  });

  it('the Home menu has an Account row', async () => {
    mockReleased = true;
    installLinks();
    await openHome();
    fireEvent.press(screen.getByTestId('home-pelican'));
    expect(textOf('about-menu-account')).toContain('Sign in or create one');
  });
});
