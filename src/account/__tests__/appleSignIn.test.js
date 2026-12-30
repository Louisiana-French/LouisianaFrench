import * as Apple from 'expo-apple-authentication';
import { createHash } from 'node:crypto';
import { Platform } from 'react-native';

import { appleSignIn } from '../appleSignIn';

jest.mock('expo-apple-authentication', () => ({
  AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 }, isAvailableAsync: jest.fn(), signInAsync: jest.fn(),
  AppleAuthenticationCredentialState: { REVOKED: 0, AUTHORIZED: 1, NOT_FOUND: 2, TRANSFERRED: 3 },
  getCredentialStateAsync: jest.fn(), addRevokeListener: jest.fn()
}));
jest.mock('expo-crypto', () => {
  const node = jest.requireActual('node:crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'sha256' },
    getRandomBytes: (size) => new Uint8Array(node.randomBytes(size)),
    digestStringAsync: async (algorithm, text) => node.createHash(algorithm).update(text).digest('hex')
  };
});

const available = Apple.isAvailableAsync;
const signInAsync = Apple.signInAsync;
const answer = (identityToken) => ({ identityToken });
const os = Platform.OS;

beforeEach(() => {
  available.mockReset().mockResolvedValue(true);
  signInAsync.mockReset().mockResolvedValue(answer('apple-token'));
});
afterEach(() => { Platform.OS = os; });

describe('appleSignIn', () => {
  it('is offered on iOS alone, and only when iOS says so', async () => {
    expect(await appleSignIn.available()).toBe(true);
    available.mockResolvedValue(false);
    expect(await appleSignIn.available()).toBe(false);
    available.mockReset().mockResolvedValue(true);
    Platform.OS = 'android';
    expect(await appleSignIn.available()).toBe(false);
    expect(available).not.toHaveBeenCalled();
  });

  it('asks for the email alone, and gives Apple only the hash of a new nonce each time', async () => {
    const first = await appleSignIn.signIn();
    const second = await appleSignIn.signIn();
    expect(first?.token).toBe('apple-token');
    expect(first?.nonce).toMatch(/^[0-9a-f]{64}$/);
    expect(second?.nonce).not.toBe(first?.nonce);
    expect(signInAsync.mock.calls[0]).toEqual([{
      requestedScopes: [Apple.AppleAuthenticationScope.EMAIL],
      nonce: createHash('sha256').update(String(first?.nonce)).digest('hex')
    }]);
  });

  it('asks for no detail when it only needs a code', async () => {
    signInAsync.mockResolvedValue({ identityToken: 'apple-token', authorizationCode: 'code-1' });
    expect(await appleSignIn.authorize()).toBe('code-1');
    expect(signInAsync.mock.calls).toEqual([[{ requestedScopes: [] }]]);
    signInAsync.mockRejectedValue(Object.assign(new Error('canceled'), { code: 'ERR_REQUEST_CANCELED' }));
    expect(await appleSignIn.authorize()).toBeNull();
    signInAsync.mockResolvedValue({ identityToken: 'apple-token', authorizationCode: null });
    await expect(appleSignIn.authorize()).rejects.toThrow('no authorization code');
  });

  it('says stopped only when Apple says revoked', async () => {
    for (const [state, stopped] of [[0, true], [1, false], [2, false], [3, false]]) {
      Apple.getCredentialStateAsync.mockResolvedValue(state);
      expect(await appleSignIn.stopped('apple-sub')).toBe(stopped);
    }
    expect(Apple.getCredentialStateAsync).toHaveBeenLastCalledWith('apple-sub');
  });

  it('listens for a stop in iOS Settings, on iOS alone', () => {
    const remove = jest.fn();
    Apple.addRevokeListener.mockReturnValue({ remove });
    const listener = () => {};
    appleSignIn.onRevoked(listener)();
    expect(Apple.addRevokeListener).toHaveBeenCalledWith(listener);
    expect(remove).toHaveBeenCalledTimes(1);
    Platform.OS = 'android';
    appleSignIn.onRevoked(listener)();
    expect(Apple.addRevokeListener).toHaveBeenCalledTimes(1);
  });

  it('returns null when the learner closes the sheet, and throws for anything else', async () => {
    signInAsync.mockRejectedValue(Object.assign(new Error('canceled'), { code: 'ERR_REQUEST_CANCELED' }));
    expect(await appleSignIn.signIn()).toBeNull();
    signInAsync.mockRejectedValue(Object.assign(new Error('failed'), { code: 'ERR_REQUEST_FAILED' }));
    await expect(appleSignIn.signIn()).rejects.toThrow('failed');
    signInAsync.mockResolvedValue(answer(null));
    await expect(appleSignIn.signIn()).rejects.toThrow('no identity token');
  });
});
