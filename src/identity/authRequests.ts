// supabase-js stores the session of any answer, however late it comes. So a request that the learner
// moved on from must not be answered at all.
export type AuthRequestKind = 'signIn' | 'saveUser';
type Kind = AuthRequestKind | 'signOut';

// supabase-js keeps the session until the sign-out request ends, and React Native sets no time limit on it.
const SIGN_OUT_LIMIT_MS = 10000;

function kindOf(url: string, method = 'GET'): Kind | null {
  if (url.includes('/auth/v1/logout')) return 'signOut';
  // supabase-js itself drops a renewal that comes too late.
  if (url.includes('grant_type=refresh_token')) return null;
  if (/\/auth\/v1\/(token|signup)/.test(url)) return 'signIn';
  return url.includes('/auth/v1/user') && method === 'PUT' ? 'saveUser' : null;
}

export function createAuthRequests() {
  const open = new Map<() => void, { kind: Kind; body: string }>();
  const refused = new Set<string>();
  const offline = () => new TypeError('Network request failed');
  // An email's password or a link's code tells which request it is.
  function stop(secret: string) {
    for (const [end, { body }] of [...open]) if (body.includes(secret)) end();
  }
  return {
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const kind = kindOf(String(input instanceof Request ? input.url : input), init?.method);
      if (!kind) return fetch(input, init);
      const body = String(init?.body ?? '');
      if ([...refused].some((secret) => body.includes(secret))) throw offline();
      const controller = new AbortController();
      let end = () => {};
      const stopped = new Promise<never>((_resolve, reject) => {
        end = () => {
          controller.abort();
          reject(offline());
        };
      });
      const timer = kind === 'signOut' ? setTimeout(end, SIGN_OUT_LIMIT_MS) : undefined;
      open.set(end, { kind, body });
      try {
        return await Promise.race([whole(fetch(input, { ...init, signal: controller.signal })), stopped]);
      } finally {
        clearTimeout(timer);
        open.delete(end);
      }
    },
    giveUp(...kinds: AuthRequestKind[]) {
      for (const [end, { kind }] of [...open]) if (kinds.some((given) => given === kind)) end();
    },
    stop,
    // For a request that supabase-js can hold back and send later.
    refuse(secret: string) {
      refused.add(secret);
      stop(secret);
    }
  };
}

// The app's fetch answers before the body has come, and a request can only be given up until it answers.
async function whole(request: Promise<Response>) {
  const response = await request;
  const text = await response.text();
  return Object.assign(response, { json: async () => JSON.parse(text) });
}
