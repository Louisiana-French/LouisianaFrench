import assert from 'node:assert/strict'
import { clientSecret, revokeApple } from './apple.ts'

const SUB = '001234.abcdef.0001'
const CLIENT_ID = 'com.example.app'
const NOW = 1_800_000_000_999

type Call = { url: string; init: RequestInit }

Deno.test('the client secret is a five minute ES256 JWT for this app', async () => {
  const { pem, publicKey } = await throwawayKey()
  const token = await clientSecret({ teamId: 'TEAM123456', keyId: 'KEY1234567', clientId: CLIENT_ID, privateKey: pem }, NOW)
  const [head, body, signature] = token.split('.')
  assert.deepEqual(JSON.parse(decode(head)), { alg: 'ES256', kid: 'KEY1234567', typ: 'JWT' })
  assert.deepEqual(JSON.parse(decode(body)), {
    iss: 'TEAM123456', iat: 1_800_000_000, exp: 1_800_000_300, aud: 'https://appleid.apple.com', sub: CLIENT_ID
  })
  const valid = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' }, publicKey, bytes(signature), new TextEncoder().encode(`${head}.${body}`)
  )
  assert.equal(valid, true)
  assert.doesNotMatch(token, /[+/=]/)
})

Deno.test('a code is exchanged, then the refresh token is revoked', async () => {
  const { result, calls } = await run([tokens(), new Response(null, { status: 200 })])
  assert.deepEqual(result, { kind: 'revoked' })
  assert.deepEqual(calls.map((call) => call.url), [
    'https://appleid.apple.com/auth/token', 'https://appleid.apple.com/auth/revoke'
  ])
  for (const { init } of calls) {
    assert.equal(init.method, 'POST')
    assert.equal(new Headers(init.headers).get('content-type'), 'application/x-www-form-urlencoded')
    assert.ok(init.signal, 'each call has a time limit')
  }
  const [exchange, revoke] = calls.map((call) => Object.fromEntries(new URLSearchParams(String(call.init.body))))
  assert.equal(exchange.client_secret.split('.').length, 3)
  assert.equal(revoke.client_secret, exchange.client_secret)
  delete exchange.client_secret
  delete revoke.client_secret
  assert.deepEqual(exchange, { client_id: CLIENT_ID, grant_type: 'authorization_code', code: 'c0de&x=1' })
  assert.deepEqual(revoke, { client_id: CLIENT_ID, token: 'refresh+/=', token_type_hint: 'refresh_token' })
})

Deno.test('a code from another Apple account or another app is a mismatch and revokes nothing', async () => {
  const others: Record<string, string>[] = [{ sub: 'someone-else', aud: CLIENT_ID }, { sub: SUB, aud: 'com.other.app' }, {}]
  for (const claims of others) {
    const { result, calls } = await run([tokens(claims)])
    assert.deepEqual(result, { kind: 'mismatch' })
    assert.equal(calls.length, 1)
  }
})

Deno.test('a failed exchange is apple_exchange_failed and stops there', async () => {
  const answers: (Response | Error)[] = [
    Response.json({ error: 'invalid_grant' }, { status: 400 }),
    new Response('<html>', { status: 200 }),
    Response.json({ id_token: idToken({ sub: SUB, aud: CLIENT_ID }) }),
    Response.json({ refresh_token: 'r' }),
    Response.json({ id_token: 'not a token', refresh_token: 'r' }),
    Response.json(null),
    new Error('network')
  ]
  for (const answer of answers) {
    const { result, calls } = await run([answer])
    assert.deepEqual(result, { kind: 'failed', reason: 'apple_exchange_failed' })
    assert.equal(calls.length, 1)
  }
})

Deno.test('a failed revoke is apple_revoke_failed', async () => {
  for (const answer of [Response.json({ error: 'invalid_request' }, { status: 400 }), new Error('network')]) {
    const { result } = await run([tokens(), answer])
    assert.deepEqual(result, { kind: 'failed', reason: 'apple_revoke_failed' })
  }
})

Deno.test('a missing or unreadable secret is apple_config_missing and never reaches Apple', async () => {
  const whole = await config()
  for (const name of Object.keys(whole)) {
    const { result, calls } = await run([], { ...whole, [name]: undefined })
    assert.deepEqual(result, { kind: 'failed', reason: 'apple_config_missing' }, name)
    assert.equal(calls.length, 0)
  }
  const broken = await run([], { ...whole, APPLE_PRIVATE_KEY: 'not a key' })
  assert.deepEqual(broken.result, { kind: 'failed', reason: 'apple_config_missing' })
})

Deno.test('a private key saved on one line with \\n still works', async () => {
  const whole = await config()
  const oneLine = { ...whole, APPLE_PRIVATE_KEY: whole.APPLE_PRIVATE_KEY?.replace(/\n/g, '\\n') }
  const { result } = await run([tokens(), new Response(null, { status: 200 })], oneLine)
  assert.deepEqual(result, { kind: 'revoked' })
})

Deno.test('both calls to Apple share one time limit', async () => {
  const signals: (AbortSignal | null | undefined)[] = []
  const values = await config()
  const send = ((_url: string, init: RequestInit) => {
    signals.push(init.signal)
    if (signals.length === 1) return Promise.resolve(tokens())
    return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)))
  }) as unknown as typeof fetch
  const result = await revokeApple('code', SUB, { fetch: send, env: (name) => values[name], waitMs: 20 })
  assert.deepEqual(result, { kind: 'failed', reason: 'apple_revoke_failed' })
  assert.equal(signals.length, 2)
  assert.equal(signals[0], signals[1])
})

async function run(answers: (Response | Error)[], env?: Record<string, string | undefined>) {
  const values = env ?? await config()
  const calls: Call[] = []
  const send = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const answer = answers[calls.length - 1]
    if (!answer) throw new Error(`unexpected call to ${url}`)
    if (answer instanceof Error) throw answer
    return answer
  }) as unknown as typeof fetch
  const result = await revokeApple('c0de&x=1', SUB, { fetch: send, env: (name) => values[name], now: () => NOW })
  return { result, calls }
}

async function config(): Promise<Record<string, string | undefined>> {
  return {
    APPLE_TEAM_ID: 'TEAM123456',
    APPLE_KEY_ID: 'KEY1234567',
    APPLE_CLIENT_ID: CLIENT_ID,
    APPLE_PRIVATE_KEY: (await throwawayKey()).pem
  }
}

// Made for each test and never saved.
async function throwawayKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  const lines = btoa(String.fromCharCode(...der)).match(/.{1,64}/g) ?? []
  const label = 'PRIVATE KEY'
  return { pem: [`-----BEGIN ${label}-----`, ...lines, `-----END ${label}-----`, ''].join('\n'), publicKey: pair.publicKey }
}

function tokens(claims: Record<string, string> = { sub: SUB, aud: CLIENT_ID }): Response {
  return Response.json({ id_token: idToken(claims), refresh_token: 'refresh+/=' })
}

function idToken(claims: Record<string, string>): string {
  return `e30.${btoa(JSON.stringify(claims)).replace(/=+$/, '')}.sig`
}

function bytes(base64url: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0))
}

function decode(base64url: string): string {
  return new TextDecoder().decode(bytes(base64url))
}
