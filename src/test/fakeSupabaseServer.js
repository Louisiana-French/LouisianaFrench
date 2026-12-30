// A small Supabase server behind `fetch`, for the real @supabase/supabase-js. Nothing leaves the machine.
import { act } from '@testing-library/react-native';
import { Buffer } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import { Linking } from 'react-native';

import { settle as advance } from './playApp';

// Web Crypto answers on real time, so fake timers alone do not wait for it.
const realTimeout = jest.requireActual('node:timers').setTimeout;
export async function settle(ms) {
  for (let i = 0; i < 3; i += 1) {
    await act(() => new Promise((resolve) => { realTimeout(resolve, 5); }));
    await advance(i ? 50 : ms);
  }
}

export const LINK = 'com.westleysturhan.louisianafrench://auth/callback';
const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const reply = (status, body) => ({
  ok: status < 300, status, headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => body, text: async () => JSON.stringify(body)
});
export const failure = (status, code, msg) => reply(status, { code: status, error_code: code, msg });

export function installSupabase({ accountsOn = true } = {}) {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://project.example.invalid';
  if (accountsOn) process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = 'public-key';
  if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  }
  const server = {
    requests: [], codes: new Map(), usernames: { u1: 'Ada' }, onBoard: new Set(), xp: {}, refreshes: 0, override: null, expiresIn: 3600,
    user: { id: 'u1', aud: 'authenticated', email: 'ada@example.com', app_metadata: { provider: 'email' }, user_metadata: {} }
  };
  const session = () => {
    const exp = Math.floor(Date.now() / 1000) + server.expiresIn;
    return {
      access_token: `${part({ alg: 'none' })}.${part({ sub: server.user.id, exp, session_id: 's1' })}.x`,
      token_type: 'bearer', expires_in: server.expiresIn, expires_at: exp,
      refresh_token: `refresh-${server.refreshes += 1}`, user: server.user
    };
  };
  Object.assign(server, { reply, session });
  // One board for both Languages, always in the week of Dec 28, 2026.
  function board(me, language) {
    const names = { ...server.usernames };
    const ids = [...server.onBoard].filter((id) => names[id] && server.xp[id]).sort((a, b) => server.xp[b] - server.xp[a]);
    const top = ids.map((id, at) => ({
      rank: at + 1, username: names[id], xp: server.xp[id], tied: false, podium: at < 3 ? at + 1 : null, activeWeek: server.xp[id] >= 500, isMe: id === me
    }));
    const mine = top.find(({ isMe }) => isMe);
    const above = mine && top[mine.rank - 2];
    const state = [[!me, 'guest'], [!names[me], 'no_username'], [!server.onBoard.has(me), 'not_joined'], [!mine, 'no_xp']].find(([is]) => is)?.[1] ?? 'ranked';
    return {
      weekStart: '2026-12-28', startsAt: '2026-12-28T06:00:00Z', endsAt: '2027-01-04T06:00:00Z', language, rankedCount: top.length, top, around: [],
      me: mine
        ? { state, rank: mine.rank, xp: mine.xp, tied: false, gapToNext: above ? above.xp - mine.xp : null, nextRank: above ? above.rank : null }
        : { state, ...(state === 'no_username' || state === 'not_joined' ? { xp: server.xp[me] ?? 0 } : null) }
    };
  }
  const realFetch = global.fetch;
  global.fetch = async (input, init = {}) => {
    const url = new URL(input?.url ?? input);
    const call = `${init.method ?? 'GET'} ${url.pathname}${url.searchParams.get('grant_type') ? `?${url.searchParams.get('grant_type')}` : ''}`;
    const body = init.body ? JSON.parse(init.body) : null;
    const auth = new Headers(init.headers).get('authorization');
    // The public key alone is a Guest.
    const me = auth?.split('.').length === 3 ? JSON.parse(Buffer.from(auth.split('.')[1], 'base64url')).sub : null;
    server.requests.push({ call, body, auth });
    const forced = await server.override?.(call, body);
    if (forced) return forced;
    switch (call) {
      case 'POST /auth/v1/token?pkce': {
        const user = server.codes.get(body.auth_code);
        server.codes.delete(body.auth_code); // A code works once.
        if (!user) return failure(404, 'flow_state_not_found', 'invalid flow state, no valid flow state found');
        return reply(200, session());
      }
      case 'POST /auth/v1/token?password':
      case 'POST /auth/v1/token?refresh_token': return reply(200, session());
      case 'POST /auth/v1/signup': return reply(200, { ...server.user, email: body.email, confirmation_sent_at: 'now' });
      case 'POST /auth/v1/recover': return reply(200, {});
      case 'PUT /auth/v1/user': return reply(200, server.user);
      case 'POST /auth/v1/logout': return reply(204, null);
      case 'GET /rest/v1/profiles': return reply(200, [{ username: server.usernames[server.user.id] ?? null }]);
      case 'POST /rest/v1/rpc/leaderboard': return reply(200, board(me, body.language));
      case 'POST /rest/v1/rpc/set_leaderboard_opt_in':
        if (!server.usernames[me]) return reply(200, { ok: false, reason: 'no_username' });
        server.onBoard[body.join ? 'add' : 'delete'](me);
        return reply(200, { ok: true, optedIn: body.join });
      case 'POST /rest/v1/rpc/check_username': return reply(200, { status: 'available' });
      case 'POST /rest/v1/rpc/set_username':
        server.usernames[me] = body.proposed;
        return reply(200, { ok: true, username: body.proposed });
      default: return failure(500, 'unexpected', call);
    }
  };
  server.calls = (match) => server.requests.filter(({ call }) => call.includes(match));
  server.uninstall = () => {
    global.fetch = realFetch;
    delete process.env.EXPO_PUBLIC_SUPABASE_URL;
    delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  };
  return server;
}

// React Native's Linking: a launch link that getInitialURL keeps returning, and `url` events.
export function installLinks(launchUrl = null) {
  const listeners = new Set();
  Linking.getInitialURL.mockImplementation(async () => links.launchUrl);
  Linking.addEventListener.mockImplementation((type, listener) => {
    if (type === 'url') listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  });
  const links = {
    launchUrl,
    listeners,
    async open(url) {
      await act(async () => { for (const listener of [...listeners]) listener({ url }); });
      await settle();
    }
  };
  return links;
}

export function mockSecureStore() {
  const kept = new Map();
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
    getItemAsync: jest.fn(async (key) => kept.get(key) ?? null),
    setItemAsync: jest.fn(async (key, value) => { kept.set(key, value); }),
    deleteItemAsync: jest.fn(async (key) => { kept.delete(key); })
  };
}
