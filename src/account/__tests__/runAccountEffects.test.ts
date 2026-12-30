import { describe, expect, it, jest } from '@jest/globals';

import type { AuthResult, DeleteResult, Effect, Identity } from '../accountMachine';
import type { AccountConnector } from '../accountConnector';
import { openAccount, runAccountEffect } from '../runAccountEffects';

const ada: Identity = {
  id: 'learner-1',
  email: 'ada@example.com',
  username: null,
  provider: 'email'
};

const emailEffects: Effect[] = [
  { run: 'sendReset', email: 'ada@example.com' },
  { run: 'sendConfirm', email: 'ada@example.com' }
];

function hang<T>(): Promise<T> {
  return new Promise(() => {});
}

describe('runAccountEffect', () => {
  it('settles an email or a delete that hangs, and a timeout is a network failure', async () => {
    const hanging = port({
      sendReset: () => hang<AuthResult>(),
      sendConfirm: () => hang<AuthResult>(),
      deleteAccount: () => hang<DeleteResult>()
    });
    for (const effect of emailEffects) {
      const events: unknown[] = [];
      await runAccountEffect(effect, hanging, (event) => events.push(event), 20);
      expect(events).toEqual([{ type: 'authSettled', result: { ok: false, failure: 'network' } }]);
    }

    const deleted: unknown[] = [];
    const deleteOutcome = await Promise.race([
      runAccountEffect(
        { run: 'deleteAccount' },
        hanging,
        (event) => deleted.push(event),
        20
      ).then(() => 'settled'),
      new Promise((resolve) => setTimeout(() => resolve('hung'), 80))
    ]);
    expect(deleteOutcome).toBe('settled');
    expect(deleted).toEqual([{ type: 'deleteSettled', result: { ok: false, failure: 'network' } }]);

    const thrown: unknown[] = [];
    await runAccountEffect(
      { run: 'signIn', email: 'ada@example.com', password: 'secret' },
      { ...hanging, signIn: async () => { throw new Error('down'); } },
      (event) => thrown.push(event),
      20
    );
    expect(thrown).toEqual([{ type: 'authSettled', result: { ok: false, failure: 'unknown' } }]);
  });

  it('drops the answer to an older form', async () => {
    let answer: (value: AuthResult) => void = () => {};
    const events: unknown[] = [];
    const connector = port({
      signIn: () => new Promise((resolve) => { answer = resolve; }),
      updatePassword: () => Promise.resolve({ ok: false, failure: 'weakPassword' })
    });
    const older = runAccountEffect({ run: 'signIn', email: 'ada@example.com', password: 'secret' }, connector, (event) => events.push(event));
    const newer = runAccountEffect({ run: 'updatePassword', password: 'secret' }, connector, (event) => events.push(event));
    answer({ ok: true, identity: ada });
    await Promise.all([older, newer]);
    expect(events).toEqual([{ type: 'authSettled', result: { ok: false, failure: 'weakPassword' } }]);
  });

  it('gives up saving a username that hangs', async () => {
    const events: unknown[] = [];
    await runAccountEffect({ run: 'setUsername', name: 'Ada' }, port({ setUsername: () => hang() }), (event) => events.push(event), 20);
    expect(events).toEqual([{ type: 'usernameSettled', result: { ok: false, reason: 'network' } }]);
  });

  it('dispatches signedOut after a sign-out request even when sign-out throws', async () => {
    const events: unknown[] = [];
    await runAccountEffect(
      { run: 'signOut' },
      port({
        signOut: async () => {
          throw new Error('local sign-out failed');
        }
      }),
      (event) => events.push(event)
    );
    expect(events).toEqual([{ type: 'signedOut' }]);
  });

  it('turns any delete error into deleteSettled, with unknown as the fallback', async () => {
    const thrown: unknown[] = [];
    await runAccountEffect(
      { run: 'deleteAccount' },
      port({
        deleteAccount: async () => {
          throw new Error('database');
        }
      }),
      (event) => thrown.push(event)
    );
    expect(thrown).toEqual([
      { type: 'deleteSettled', result: { ok: false, failure: 'unknown' } }
    ]);

  });

  it('dispatches opened only when the modal opens or the learner continues', async () => {
    const events: unknown[] = [];
    const dispatch = (event: unknown) => events.push(event);
    await runAccountEffect(
      { run: 'signIn', email: 'ada@example.com', password: 'secret' },
      port({
        signIn: async () => ({ ok: true, identity: ada })
      }),
      dispatch,
      20
    );
    openAccount(null, dispatch);
    openAccount(ada, dispatch);
    expect(events).toEqual([
      { type: 'authSettled', result: { ok: true, identity: ada } },
      { type: 'opened', identity: null },
      { type: 'opened', identity: ada }
    ]);
  });

  it('waits 400ms after the last valid draft and drops the earlier check', async () => {
    jest.useFakeTimers();
    try {
      const calls: string[] = [];
      const connector = port({
        checkUsername: async (value: string) => {
          calls.push(value);
          return { status: 'available' };
        }
      });
      const events: unknown[] = [];
      const first = runAccountEffect({ run: 'checkUsername', value: 'Ada' }, connector, (event) => events.push(event));
      await jest.advanceTimersByTimeAsync(200);
      const second = runAccountEffect({ run: 'checkUsername', value: 'Adam' }, connector, (event) => events.push(event));
      await jest.advanceTimersByTimeAsync(200);
      expect(calls).toEqual([]);
      await jest.advanceTimersByTimeAsync(200);
      await Promise.all([first, second]);
      expect(calls).toEqual(['Adam']);
      expect(events).toEqual([
        { type: 'usernameChecked', value: 'Adam', result: { status: 'available' } }
      ]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('drops the first Ada reply when the draft goes Ada, then Adam, then Ada', async () => {
    jest.useFakeTimers();
    try {
      const adaReplies: ((value: { status: 'taken' | 'available' }) => void)[] = [];
      const adamReplies: ((value: { status: 'available' }) => void)[] = [];
      const connector = port({
        checkUsername: (value: string) => new Promise((resolve) => {
          if (value === 'Ada') adaReplies.push(resolve);
          else adamReplies.push(resolve);
        })
      });
      const events: unknown[] = [];
      const first = runAccountEffect({ run: 'checkUsername', value: 'Ada' }, connector, (event) => events.push(event));
      await jest.advanceTimersByTimeAsync(400);
      const middle = runAccountEffect({ run: 'checkUsername', value: 'Adam' }, connector, (event) => events.push(event));
      await jest.advanceTimersByTimeAsync(400);
      const last = runAccountEffect({ run: 'checkUsername', value: 'Ada' }, connector, (event) => events.push(event));
      await jest.advanceTimersByTimeAsync(400);
      expect(adaReplies).toHaveLength(2);
      expect(adamReplies).toHaveLength(1);
      adaReplies[0]({ status: 'taken' });
      adamReplies[0]({ status: 'available' });
      adaReplies[1]({ status: 'available' });
      await Promise.all([first, middle, last]);
      expect(events).toEqual([
        { type: 'usernameChecked', value: 'Ada', result: { status: 'available' } }
      ]);
    } finally {
      jest.useRealTimers();
    }
  });
});

function port(overrides: Partial<AccountConnector>): AccountConnector {
  return {
    signIn: async () => ({ ok: false, failure: 'unknown' }),
    signUp: async () => ({ ok: false, failure: 'unknown' }),
    sendReset: async () => ({ ok: false, failure: 'unknown' }),
    sendConfirm: async () => ({ ok: false, failure: 'unknown' }),
    updatePassword: async () => ({ ok: false, failure: 'unknown' }),
    signInWithProvider: async () => ({ ok: false, failure: 'unknown' }),
    signOut: async () => {},
    deleteAccount: async () => ({ ok: false, failure: 'unknown' }),
    setUsername: async () => ({ ok: false, reason: 'network' }),
    checkUsername: async () => ({ status: 'error' }),
    consumeAuthUrl: async () => null,
    appleAvailable: async () => false,
    sessionChanged: () => {},
    bind() {},
    ...overrides
  };
}
