// The real supabase-js: the leaderboard is reached through the identity connector, with the learner's own token.
import { act } from '@testing-library/react-native';

import { createIdentityConnector, createSupabaseIdentityConnector } from '../../identity/connector';
import { failure, installSupabase, settle } from '../../test/fakeSupabaseServer';
import { setupAppTests } from '../../test/setupAppTest';

jest.mock('expo-secure-store', () => require('../../test/fakeSupabaseServer').mockSecureStore());
setupAppTests();

const EVENT = {
  clientEventId: '3f0c8a52-6d0b-4a55-9a0e-1c6f2f1d7b11', amount: 10, language: 'kreole', earnedAt: '2026-12-30T18:04:05.123Z'
};
let server;
beforeEach(() => { server = installSupabase(); });
afterEach(() => server.uninstall());

it('sends a signed-in learner’s XP with their token', async () => {
  const connector = createSupabaseIdentityConnector();
  await act(async () => { await connector.account.signIn('ada@example.com', 'long-enough-1'); });
  const recorded = { accepted: [EVENT.clientEventId], duplicate: [], rejected: [] };
  server.override = (call) => (call.endsWith('/rpc/record_xp') ? server.reply(200, recorded) : null);

  expect(await connector.leaderboard.recordXp([EVENT])).toEqual({ ok: true, ...recorded });

  const [{ call, auth, body }] = server.calls('/rpc/');
  expect(call).toBe('POST /rest/v1/rpc/record_xp');
  expect(auth).toMatch(/^Bearer .+\..+\.\w+$/);
  expect(body.events).toHaveLength(1);
  connector.stop();
});

it('lets a guest read the board, and says when the server fails', async () => {
  const connector = createSupabaseIdentityConnector();
  await settle();
  const answered = {
    weekStart: '2026-12-28', startsAt: '2026-12-28T06:00:00+00:00', endsAt: '2027-01-04T06:00:00+00:00',
    language: 'cajun', rankedCount: 0, top: [], around: [], me: { state: 'guest' }
  };
  server.override = () => server.reply(200, answered);
  expect(await connector.leaderboard.getLeaderboard({ language: 'cajun' })).toEqual({ ok: true, board: answered });

  server.override = () => failure(500, 'unexpected', 'down');
  expect(await connector.leaderboard.getLeaderboard({ language: 'cajun' })).toEqual({ ok: false, reason: 'network' });
  connector.stop();
});

it('answers without a server when sign-in is not configured', async () => {
  const { leaderboard } = createIdentityConnector({ client: null });
  expect(await leaderboard.setLeaderboardOptIn(true)).toEqual({ ok: false, reason: 'network' });
});
