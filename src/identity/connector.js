import { createClient } from '@supabase/supabase-js';
import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { Linking, Platform } from 'react-native';

import { createAccountConnector, firstOf } from '../account/accountConnector';
import { asProvider } from '../account/accountMachine';
import { appleSignIn } from '../account/appleSignIn';
import { openAuthBrowser } from '../account/authBrowser';
import { resolveAuthRedirect } from '../account/authLink';
import { createLeaderboard } from '../leaderboard/leaderboardRpc';
import { createAuthRequests } from './authRequests';
import { createSessionStore } from './sessionStore';
import { loadProfileUsername } from './username';

const AUTH_REDIRECT = resolveAuthRedirect({
  host: Constants.appOwnership === 'expo' ? Constants.expoConfig?.hostUri || null : null
});

const SESSION_LIMIT_MS = 15000;

// Read from the phone itself. Without network, supabase-js finds no session once the access token has run out.
async function storedUser(client, stored) {
  const session = stored ? await stored.read() : (await client.auth.getSession()).data?.session;
  return session?.user?.id ? session.user : null;
}

async function identityOf(client, user) {
  return user && {
    id: user.id,
    email: user.email || '',
    username: await loadProfileUsername(client, user.id),
    provider: asProvider(user.app_metadata?.provider)
  };
}

export function createIdentityConnector({ client, openBrowser, apple, requests, stored } = {}) {
  const listeners = new Set();
  let identity = null;
  let announced = false;
  function announce(next) {
    const previous = identity;
    announced = true;
    identity = typeof next === 'function' ? next(previous) : next;
    // One sign-out is told twice: by supabase-js and by the call that asked for it.
    if (identity === null && previous === null) return;
    for (const listener of listeners) listener(identity);
  }
  const account = createAccountConnector({ client, openBrowser, apple, requests, stored, redirectTo: AUTH_REDIRECT, onIdentity: announce });
  // supabase-js ends the session itself when the server refuses to renew it. It keeps it without network.
  client?.auth.onAuthStateChange?.((event) => {
    if (event === 'SIGNED_OUT') announce(null);
    account.sessionChanged(event);
    if (event === 'TOKEN_REFRESHED') void readUsernameAgain();
  });
  // An app that started without network could not read the username.
  async function readUsernameAgain() {
    if (!identity || identity.username !== null) return Boolean(identity);
    const { id } = identity;
    const username = await loadProfileUsername(client, id);
    if (username && identity?.id === id && identity.username === null) announce({ ...identity, username });
    return Boolean(username) && identity?.id === id;
  }
  const found = client ? storedUser(client, stored) : Promise.resolve(null);
  const ready = found.then((user) => identityOf(client, user)).then((next) => {
    if (!announced) identity = next;
  });

  return {
    async getIdentity() {
      await ready;
      return identity;
    },
    // Who is here, without waiting for the username.
    async getLearnerId() {
      const user = await found;
      return (announced ? identity : user)?.id ?? null;
    },
    // Whose token a call carries. At a sign-in it changes before the Identity, which waits for the username.
    async getSessionUserId() {
      // Without network, supabase-js can wait for ever for a session that ran out.
      const answer = client ? await firstOf(client.auth.getSession(), SESSION_LIMIT_MS) : null;
      return answer === 'timeout' ? null : answer?.data?.session?.user?.id ?? null;
    },
    readUsernameAgain,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // Android can close the app and open it again in the same process, which makes a new connector.
    stop() {
      void client?.auth.stopAutoRefresh?.();
    },
    account,
    leaderboard: createLeaderboard(async (fn, args) => (
      client?.rpc ? client.rpc(fn, args) : { data: null, error: { message: 'unavailable' } }
    ))
  };
}

function storedSession(storage, key) {
  return {
    async read() {
      try {
        return JSON.parse(await storage.getItem(key));
      } catch {
        return null;
      }
    },
    forget: () => storage.removeItem(key)
  };
}

export function createSupabaseIdentityConnector(env = {
  EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
  EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
}) {
  // Read the flag in place: Expo inlines it at build time, so release builds drop this branch and the fake.
  if (process.env.EXPO_PUBLIC_E2E === '1') {
    return createIdentityConnector(require('../test/fakeAccountClient').createFakeAccount());
  }
  const url = env.EXPO_PUBLIC_SUPABASE_URL;
  const key = env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    return createIdentityConnector({ client: null });
  }

  const requests = createAuthRequests();
  const storage = createSessionStore();
  // The name supabase-js gives it by default.
  const storageKey = `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;
  const client = createClient(url, key, {
    global: { fetch: requests.fetch },
    auth: {
      storage,
      storageKey,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      flowType: 'pkce'
    }
  });

  return createIdentityConnector({
    client,
    apple: appleSignIn,
    requests,
    stored: storedSession(storage, storageKey),
    openBrowser: (url) => openAuthBrowser(url, AUTH_REDIRECT, {
      platform: Platform.OS,
      browser: WebBrowser,
      linking: Linking
    })
  });
}
