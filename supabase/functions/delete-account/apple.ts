export type AppleReason = 'apple_config_missing' | 'apple_exchange_failed' | 'apple_revoke_failed'
export type AppleOutcome =
  | { kind: 'revoked' }
  | { kind: 'mismatch' }
  | { kind: 'failed'; reason: AppleReason }

type AppleConfig = { teamId: string; keyId: string; clientId: string; privateKey: string }
export type Env = (name: string) => string | undefined
type AppleTools = { fetch: typeof fetch; env: Env; now: () => number; waitMs: number }

const AUDIENCE = 'https://appleid.apple.com'
const SECRET_SECONDS = 300
// For both calls together. The app stops waiting for a delete after 15 seconds.
const APPLE_WAIT_MS = 8000

// Revokes this app's access to the learner's Apple account. The code comes from a sign-in the learner
// just made on the phone and works once. Nothing about it is stored.
export async function revokeApple(code: string, appleSub: string, tools: Partial<AppleTools> = {}): Promise<AppleOutcome> {
  const { fetch: send = fetch, env = (name) => Deno.env.get(name), now = Date.now, waitMs = APPLE_WAIT_MS } = tools
  const config = readConfig(env)
  const secret = config && await clientSecret(config, now()).catch(() => null)
  if (!config || !secret) return { kind: 'failed', reason: 'apple_config_missing' }
  const credentials = { client_id: config.clientId, client_secret: secret }
  const signal = AbortSignal.timeout(waitMs)

  const tokens = await post(send, signal, '/auth/token', { ...credentials, grant_type: 'authorization_code', code })
    .then(async (response) => response.ok ? await response.json() as { id_token?: unknown; refresh_token?: unknown } : null)
    .catch(() => null)
  if (typeof tokens?.id_token !== 'string' || typeof tokens.refresh_token !== 'string') {
    return { kind: 'failed', reason: 'apple_exchange_failed' }
  }

  // The token came straight from Apple over TLS, so its signature needs no check.
  const claims = readClaims(tokens.id_token)
  if (!claims) return { kind: 'failed', reason: 'apple_exchange_failed' }
  if (claims.sub !== appleSub || claims.aud !== config.clientId) return { kind: 'mismatch' }

  const revoked = await post(send, signal, '/auth/revoke', {
    ...credentials, token: tokens.refresh_token, token_type_hint: 'refresh_token'
  }).then(async (response) => {
    await response.body?.cancel()
    return response.ok
  }).catch(() => false)
  return revoked ? { kind: 'revoked' } : { kind: 'failed', reason: 'apple_revoke_failed' }
}

function readConfig(env: Env): AppleConfig | null {
  const teamId = env('APPLE_TEAM_ID')
  const keyId = env('APPLE_KEY_ID')
  const clientId = env('APPLE_CLIENT_ID')
  const privateKey = env('APPLE_PRIVATE_KEY')
  return teamId && keyId && clientId && privateKey ? { teamId, keyId, clientId, privateKey } : null
}

export async function clientSecret({ teamId, keyId, clientId, privateKey }: AppleConfig, nowMs: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    'pkcs8', pemBytes(privateKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']
  )
  const issued = Math.floor(nowMs / 1000)
  const head = encode(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }))
  const body = encode(JSON.stringify({ iss: teamId, iat: issued, exp: issued + SECRET_SECONDS, aud: AUDIENCE, sub: clientId }))
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${head}.${body}`)
  )
  return `${head}.${body}.${base64url(new Uint8Array(signature))}`
}

// A secret set from one line can hold "\n" as two characters.
function pemBytes(pem: string): Uint8Array<ArrayBuffer> {
  const base64 = pem.replace(/\\n/g, '\n').replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s/g, '')
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
}

function post(send: typeof fetch, signal: AbortSignal, path: string, form: Record<string, string>): Promise<Response> {
  return send(`${AUDIENCE}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
    signal
  })
}

function readClaims(token: string): { sub?: unknown; aud?: unknown } | null {
  try {
    const bytes = Uint8Array.from(
      atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0)
    )
    const claims = JSON.parse(new TextDecoder().decode(bytes))
    return claims && typeof claims === 'object' ? claims : null
  } catch {
    return null
  }
}

const encode = (text: string) => base64url(new TextEncoder().encode(text))

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
