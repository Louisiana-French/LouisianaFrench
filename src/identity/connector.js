import { createClient } from '@supabase/supabase-js';
import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { Linking, Platform } from 'react-native';

import { createAccountConnector } from '../account/accountConnector';
import { openAuthBrowser } from '../account/authBrowser';
import { resolveAuthRedirect } from '../account/authLink';
import { createLeaderboard } from '../leaderboard/leaderboardRpc';
import { createSessionStore } from './sessionStore';
import { loadProfileUsername } from './username';

const AUTH_REDIRECT = resolveAuthRedirect({
  host: Constants.appOwnership === 'expo' ? Constants.expoConfig?.hostUri || null : null
});

async function storedIdentity(client) {
  const { data } = await client.auth.getSession();
  const user = data?.session?.user;
  if (!user?.id) return null;
  return {
    id: user.id,
    email: user.email || '',
    username: await loadProfileUsername(client, user.id),
    provider: user.app_metadata?.provider === 'google' ? 'google' : 'email'
  };
}

export function createIdentityConnector({ client, openBrowser } = {}) {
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
  const account = createAccountConnector({ client, openBrowser, redirectTo: AUTH_REDIRECT, onIdentity: announce });
  // supabase-js ends the session itself when the server refuses to renew it. It keeps it without network.
  client?.auth.onAuthStateChange?.((event) => {
    if (event === 'SIGNED_OUT') announce(null);
  });
  const ready = client
    ? storedIdentity(client).then((stored) => {
        if (!announced) identity = stored;
      })
    : Promise.resolve();

  return {
    async getIdentity() {
      await ready;
      return identity;
    },
    // Whose token a call carries. At a sign-in it changes before the Identity, which waits for the username.
    async getSessionUserId() {
      return (await client?.auth.getSession())?.data?.session?.user?.id ?? null;
    },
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

// supabase-js keeps the session until the sign-out request ends, and React Native sets no time limit on it.
const SIGN_OUT_LIMIT_MS = 10000;
function fetchWithSignOutLimit(input, init) {
  const request = fetch(input, init);
  if (!String(input?.url ?? input).includes('/auth/v1/logout')) return request;
  let timer;
  const limit = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new TypeError('Network request failed')), SIGN_OUT_LIMIT_MS);
  });
  return Promise.race([request, limit]).finally(() => clearTimeout(timer));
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

  const client = createClient(url, key, {
    global: { fetch: fetchWithSignOutLimit },
    auth: {
      storage: createSessionStore(),
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
      flowType: 'pkce'
    }
  });

  return createIdentityConnector({
    client,
    openBrowser: (url) => openAuthBrowser(url, AUTH_REDIRECT, {
      platform: Platform.OS,
      browser: WebBrowser,
      linking: Linking
    })
  });
}
