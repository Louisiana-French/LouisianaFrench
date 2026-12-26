// The real supabase-js client, with a small server behind `fetch`.
import { fireEvent, screen } from '@testing-library/react-native';
import { openHome, textOf } from '../../test/playApp';
import { installLinks, installSupabase, LINK } from '../../test/fakeSupabaseServer';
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

describe('Account is not released', () => {
  it('is off in the code', () => {
    expect(jest.requireActual('../../constants/accounts').ACCOUNTS_RELEASED).toBe(false);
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
});

describe('Account is released', () => {
  it('a link opens the Account window', async () => {
    mockReleased = true;
    installLinks(`${LINK}?code=x`);
    await openHome();
    expect(accountWindow()).toContain('Sign in');
  });

  it('the Home menu has an Account row', async () => {
    mockReleased = true;
    installLinks();
    await openHome();
    fireEvent.press(screen.getByTestId('home-pelican'));
    expect(textOf('about-menu-account')).toContain('Sign in or create one');
  });
});
