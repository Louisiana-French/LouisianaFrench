// supabase-js stores the session of any answer, however late it comes. So a request that the learner
// moved on from must not be answered at all.

// supabase-js keeps the session until the sign-out request ends, and React Native sets no time limit on it.
const SIGN_OUT_LIMIT_MS = 10000;

// Sign-in, sign-up, a new password and sign-out. supabase-js itself drops a renewal that comes too late.
function changesSession(url: string, method = 'GET') {
  if (url.includes('grant_type=refresh_token')) return false;
  return /\/auth\/v1\/(token|signup|logout)/.test(url) || (url.includes('/auth/v1/user') && method === 'PUT');
}

// The password or the link's code in a request tells which one it is.
function valuesIn(body: unknown): unknown[] {
  try {
    return Object.values(JSON.parse(String(body)) ?? {});
  } catch {
    return [];
  }
}

export function createAuthRequests() {
  const open = new Map<() => void, unknown[]>();
  const refused = new Set<unknown>();
  const offline = () => new TypeError('Network request failed');
  function stop(secret: string) {
    for (const [end, values] of [...open]) if (values.includes(secret)) end();
  }
  return {
    async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      const url = String(input instanceof Request ? input.url : input);
      if (!changesSession(url, init?.method)) return fetch(input, init);
      const values = valuesIn(init?.body);
      if (values.some((value) => refused.has(value))) throw offline();
      const controller = new AbortController();
      let end = () => {};
      const stopped = new Promise<never>((_resolve, reject) => {
        end = () => {
          controller.abort();
          reject(offline());
        };
      });
      const timer = url.includes('/logout') ? setTimeout(end, SIGN_OUT_LIMIT_MS) : undefined;
      open.set(end, values);
      try {
        return await Promise.race([whole(fetch(input, { ...init, signal: controller.signal })), stopped]);
      } finally {
        clearTimeout(timer);
        open.delete(end);
      }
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
