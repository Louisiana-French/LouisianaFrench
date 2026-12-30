// supabase-js stores the session of any answer, however late it comes. So a sign-in that the learner
// moved on from must not be answered at all.
export type AuthRequestKind = 'signIn' | 'saveUser';

// supabase-js keeps the session until the sign-out request ends, and React Native sets no time limit on it.
const SIGN_OUT_LIMIT_MS = 10000;

function kindOf(url: string, method = 'GET'): AuthRequestKind | 'signOut' | null {
  if (url.includes('/auth/v1/logout')) return 'signOut';
  if (/\/auth\/v1\/(token\?grant_type=(password|pkce|id_token)|signup)/.test(url)) return 'signIn';
  return url.includes('/auth/v1/user') && method === 'PUT' ? 'saveUser' : null;
}

export function createAuthRequests() {
  const open = new Map<() => void, AuthRequestKind>();
  return {
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const kind = kindOf(String(input instanceof Request ? input.url : input), init?.method);
      if (!kind) return fetch(input, init);
      const controller = new AbortController();
      let giveUp = () => {};
      const givenUp = new Promise<never>((_resolve, reject) => {
        giveUp = () => {
          controller.abort();
          reject(new TypeError('Network request failed'));
        };
      });
      const timer = kind === 'signOut' ? setTimeout(giveUp, SIGN_OUT_LIMIT_MS) : undefined;
      if (kind !== 'signOut') open.set(giveUp, kind);
      try {
        return await Promise.race([fetch(input, { ...init, signal: controller.signal }), givenUp]);
      } finally {
        clearTimeout(timer);
        open.delete(giveUp);
      }
    },
    giveUp(...kinds: AuthRequestKind[]) {
      for (const [stop, kind] of [...open]) if (kinds.includes(kind)) stop();
    }
  };
}
