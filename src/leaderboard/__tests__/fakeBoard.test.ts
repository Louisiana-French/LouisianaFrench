import { expect, it } from '@jest/globals';

import { createFakeAccount } from '../../test/fakeAccountClient';
import { createLeaderboard } from '../leaderboardRpc';

it('the fake account joins a board that the app can read', async () => {
  const { client } = createFakeAccount();
  const board = createLeaderboard(async (fn, args) => {
    if (!client.rpc) throw new Error('No rpc');
    return client.rpc(fn, args);
  });
  const read = async () => {
    const answer = await board.getLeaderboard({ language: 'cajun' });
    if (!answer.ok) throw new Error(answer.reason);
    return answer.board;
  };
  expect((await read()).me).toEqual({ state: 'guest' });
  await client.auth.signInWithPassword({ email: 'learner@example.com', password: 'password1' });
  expect((await read()).me).toEqual({ state: 'not_joined', xp: 287 });
  await board.setLeaderboardOptIn(true);
  const { me, around, top, rankedCount } = await read();
  expect(me).toEqual({ state: 'ranked', rank: 19, xp: 287, tied: false, gapToNext: 15, nextRank: 18 });
  expect(around.map(({ rank }) => rank)).toEqual([17, 18, 19, 20, 21]);
  expect(top.filter(({ tied }) => tied).map(({ rank }) => rank)).toEqual([3, 3]);
  expect(rankedCount).toBe(25);
});
