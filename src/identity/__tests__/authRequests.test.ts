import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { createAuthRequests } from '../authRequests';

const AUTH = 'https://project.example.invalid/auth/v1';
const realFetch = globalThis.fetch;
let sent: { url: string; signal?: AbortSignal | null }[];

beforeEach(() => {
  sent = [];
  globalThis.fetch = jest.fn((url: unknown, init?: RequestInit) => {
    sent.push({ url: String(url), signal: init?.signal });
    return new Promise(() => {});
  }) as unknown as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; });

const post = (path: string, body: object) => [`${AUTH}/${path}`, { method: 'POST', body: JSON.stringify(body) }] as const;

describe('createAuthRequests', () => {
  it('ends the request that carries the secret, and no other', async () => {
    const requests = createAuthRequests();
    const ended: string[] = [];
    const watch = (name: string, work: Promise<unknown>) => void work.catch((error: Error) => ended.push(`${name}: ${error.message}`));
    watch('ada', requests.fetch(...post('token?grant_type=password', { email: 'ada@example.com', password: 'a' })));
    watch('bob', requests.fetch(...post('token?grant_type=password', { email: 'bob@example.com', password: 'abc' })));
    requests.stop('a');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ended).toEqual(['ada: Network request failed']);
    expect(sent.map(({ signal }) => signal?.aborted)).toEqual([true, false]);
  });

  it('does not send a refused code later, and still sends everything else', async () => {
    const requests = createAuthRequests();
    requests.refuse('a');
    await expect(requests.fetch(...post('token?grant_type=pkce', { auth_code: 'a' }))).rejects.toThrow('Network request failed');
    void requests.fetch(...post('token?grant_type=password', { email: 'ada@example.com', password: 'abc' }));
    void requests.fetch(...post('token?grant_type=refresh_token', { refresh_token: 'a' }));
    void requests.fetch('https://project.example.invalid/rest/v1/profiles');
    expect(sent).toHaveLength(3);
    expect(sent.map(({ signal }) => !!signal)).toEqual([true, false, false]);
  });
});
