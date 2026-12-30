jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({
    auth: { getSession: async () => ({ data: { session: null } }) }
  }))
}));

// eslint-disable-next-line import/first -- jest.mock must run before these imports
import { Platform } from 'react-native';
// eslint-disable-next-line import/first -- jest.mock must run before these imports
import { createClient } from '@supabase/supabase-js';
// eslint-disable-next-line import/first -- jest.mock must run before these imports
import { createSupabaseIdentityConnector } from '../connector';

const REAL = {
  EXPO_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon-key'
};
const LINK = 'com.westleysturhan.louisianafrench://auth/callback';
const link = (type, email) => `${LINK}?type=${type}&code=${encodeURIComponent(email)}`;

function withFlag(value, run) {
  const previous = process.env.EXPO_PUBLIC_E2E;
  if (value === undefined) delete process.env.EXPO_PUBLIC_E2E;
  else process.env.EXPO_PUBLIC_E2E = value;
  createClient.mockClear();
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_E2E;
    else process.env.EXPO_PUBLIC_E2E = previous;
  }
}

const fake = () => withFlag('1', () => createSupabaseIdentityConnector(REAL));
const account = () => fake().account;

describe('E2E flag', () => {
  it.each([undefined, '', '0', 'true'])('uses the real client when the flag is %p', (value) => {
    withFlag(value, () => createSupabaseIdentityConnector(REAL));
    expect(createClient).toHaveBeenCalledTimes(1);
  });

  it('boots on the fake client, signed out, without creating a real one', async () => {
    const connector = fake();
    expect(createClient).not.toHaveBeenCalled();
    expect(await connector.getIdentity()).toBeNull();
  });
});

describe('fake account client', () => {
  it('answers for Apple’s sheet on iOS, and offers no Apple on Android', async () => {
    const apple = account();
    expect(await apple.appleAvailable()).toBe(true);
    expect(await apple.signInWithProvider('apple')).toMatchObject({
      ok: true, profileRead: true, identity: { provider: 'apple', username: null, email: 'e2e-learner@privaterelay.appleid.com' }
    });
    const os = Platform.OS;
    Platform.OS = 'android';
    try {
      expect(await account().appleAvailable()).toBe(false);
    } finally {
      Platform.OS = os;
    }
  });

  it('signs in the seeded learner with their profile username', async () => {
    expect(await account().signIn('learner@example.com', 'password1')).toEqual({
      ok: true,
      profileRead: true,
      identity: { id: expect.any(String), email: 'learner@example.com', username: 'Ada_E2E', provider: 'email' }
    });
  });

  it('refuses a wrong password, an unknown email, and a taken email', async () => {
    const a = account();
    expect(await a.signIn('learner@example.com', 'nope')).toEqual({ ok: false, failure: 'wrongCredentials' });
    expect(await a.signIn('nobody@example.com', 'password1')).toEqual({ ok: false, failure: 'wrongCredentials' });
    expect(await a.signUp('learner@example.com', 'password1', null)).toEqual({ ok: false, failure: 'emailTaken' });
  });

  it('creates an account that waits for its confirmation link', async () => {
    const a = account();
    expect(await a.signUp('new@example.com', 'password2', 'Nouveau')).toEqual({ ok: true, pending: 'confirmSignUp' });
    expect(await a.signIn('new@example.com', 'password2')).toEqual({ ok: false, failure: 'emailNotConfirmed' });
    expect(await a.consumeAuthUrl(link('signup', 'new@example.com'))).toEqual({
      type: 'opened',
      profileRead: true,
      identity: expect.objectContaining({ email: 'new@example.com', provider: 'email' })
    });
    expect(await a.setUsername('Nouveau')).toEqual({ ok: true, username: 'Nouveau' });
    expect(await a.checkUsername('Ada_E2E')).toEqual({ status: 'taken' });
    await a.signOut();
    expect(await a.signIn('new@example.com', 'password2')).toEqual(expect.objectContaining({ ok: true }));
  });

  it('resets a password through the recovery link', async () => {
    const a = account();
    expect(await a.sendReset('learner@example.com')).toEqual({ ok: true, pending: 'passwordReset' });
    expect(await a.consumeAuthUrl(link('recovery', 'learner@example.com'))).toEqual({ type: 'recoveryLinkOpened' });
    expect(await a.updatePassword('password9')).toEqual(expect.objectContaining({ ok: true }));
    await a.signOut();
    expect(await a.signIn('learner@example.com', 'password1')).toEqual({ ok: false, failure: 'wrongCredentials' });
    expect(await a.signIn('learner@example.com', 'password9')).toEqual(expect.objectContaining({ ok: true }));
  });

  it('signs in with Google without leaving the app', async () => {
    expect(await account().signInWithProvider('google')).toEqual({
      ok: true,
      profileRead: true,
      identity: { id: expect.any(String), email: 'google.learner@example.com', username: null, provider: 'google' }
    });
  });

  it('signs out, and deletes the signed-in account for good', async () => {
    const connector = fake();
    const a = connector.account;
    const { identity: { id } } = await a.signIn('learner@example.com', 'password1');
    await a.signOut();
    expect(await connector.getIdentity()).toBeNull();
    expect(await a.deleteAccount(id)).toEqual({ ok: false, failure: 'notSignedIn' });
    await a.signIn('learner@example.com', 'password1');
    expect(await a.deleteAccount(id)).toEqual({ ok: true });
    expect(await connector.getIdentity()).toBeNull();
    expect(await a.signIn('learner@example.com', 'password1')).toEqual({ ok: false, failure: 'wrongCredentials' });
  });

  it('accepts XP, and leaves the username alone', async () => {
    const connector = fake();
    await connector.account.signIn('learner@example.com', 'password1');
    const event = { clientEventId: 'e1', amount: 10, language: 'cajun', earnedAt: '2026-12-30T18:00:00.000Z' };
    expect(await connector.leaderboard.recordXp([event])).toEqual({ ok: true, accepted: ['e1'], duplicate: [], rejected: [] });
    expect(await connector.account.signIn('learner@example.com', 'password1')).toMatchObject({ identity: { username: 'Ada_E2E' } });
  });

  it('fails with a network error for an offline@ email', async () => {
    const a = account();
    expect(await a.signIn('offline@example.com', 'password1')).toEqual({ ok: false, failure: 'network' });
    expect(await a.signUp('offline@example.com', 'password1', null)).toEqual({ ok: false, failure: 'network' });
    expect(await a.sendReset('offline@example.com')).toEqual({ ok: false, failure: 'network' });
  });

  it('times out a slow@ password save', async () => {
    jest.useFakeTimers();
    try {
      const a = account();
      await a.consumeAuthUrl(link('recovery', 'slow@example.com'));
      const saving = a.updatePassword('password3');
      await jest.advanceTimersByTimeAsync(15000);
      expect(await saving).toEqual({ ok: false, failure: 'network' });
    } finally {
      jest.useRealTimers();
    }
  });
});
