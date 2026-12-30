import assert from 'node:assert/strict'
import { accountDeps, loadUser } from './adapter.ts'
import { idToken, throwawayKey } from './appleTestTools.ts'
import { handleDeleteAccount, type DeleteAccountDeps } from './handler.ts'

const URL = 'https://example.test'
const KEY = 'test-key'

Deno.test('a deleted user retry is ok and other auth errors stay notSignedIn', async () => {
  const gone = await handleDeleteAccount(post('jwt'), depsWith(jsonFetch(403, {
    code: 403,
    error_code: 'user_not_found',
    msg: 'User from sub claim in JWT does not exist'
  })))
  assert.equal(gone.status, 200)
  assert.deepEqual(await gone.json(), { ok: true })

  const session = await handleDeleteAccount(post('jwt'), depsWith(jsonFetch(403, {
    code: 403,
    error_code: 'session_not_found',
    msg: 'User from sub claim in JWT does not exist'
  })))
  assert.equal(session.status, 401)
  assert.deepEqual(await session.json(), { ok: false, failure: 'notSignedIn' })

  const empty = await handleDeleteAccount(post('jwt'), depsWith(async () => new Response(null, { status: 403 })))
  assert.equal(empty.status, 401)
  assert.deepEqual(await empty.json(), { ok: false, failure: 'notSignedIn' })

  const broken = await handleDeleteAccount(post('jwt'), depsWith(async () => new Response('{', { status: 403 })))
  assert.equal(broken.status, 401)
  assert.deepEqual(await broken.json(), { ok: false, failure: 'notSignedIn' })

  const unauthorized = await handleDeleteAccount(post('jwt'), depsWith(async () => new Response(null, { status: 401 })))
  assert.equal(unauthorized.status, 401)
  assert.deepEqual(await unauthorized.json(), { ok: false, failure: 'notSignedIn' })
})

Deno.test('getUser 401 and 403 are notSignedIn', async () => {
  for (const status of [401, 403]) {
    assert.equal((await loadUser(URL, KEY, 'jwt', statusFetch(status))).kind, 'invalid')
    const response = await handleDeleteAccount(post('jwt'), depsFor(status))
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { ok: false, failure: 'notSignedIn' })
  }
})

Deno.test('getUser 500 and 429 are unknown', async () => {
  for (const status of [500, 429]) {
    assert.equal((await loadUser(URL, KEY, 'jwt', statusFetch(status))).kind, 'unavailable')
    const response = await handleDeleteAccount(post('jwt'), depsFor(status))
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), { ok: false, failure: 'unknown' })
  }
})

Deno.test('a thrown getUser is an unknown JSON response', async () => {
  await assertUnknown(async () => {
    throw new Error('network')
  })
  await assertUnknown(async () => new Response('{', { status: 200 }))
})

Deno.test('the Apple account comes from the identity Supabase Auth returns', async () => {
  const user = (identities: unknown) => loadUser(URL, KEY, 'jwt', jsonFetch(200, { id: 'user-1', identities }))
  const google = { identity_id: 'uuid-1', id: 'google-sub', provider: 'google' }
  const apple = { identity_id: 'uuid-2', id: 'apple-sub', provider: 'apple', identity_data: { sub: 'not-this' } }
  assert.deepEqual(await user([google, apple]), { kind: 'user', user: { id: 'user-1', appleSub: 'apple-sub' } })
  for (const identities of [[google], [], undefined, null, [null]]) {
    assert.deepEqual(await user(identities), { kind: 'user', user: { id: 'user-1' } })
  }
})

Deno.test('without the Apple secrets, everyone can still delete, and the log holds one reason', async () => {
  const supabase: Record<string, string> = { SUPABASE_URL: URL, SUPABASE_SERVICE_ROLE_KEY: KEY }
  const apple = { id: 'apple-sub', provider: 'apple' }
  for (const [identities, answer, logged] of [
    [[], { ok: true }, []],
    [[apple], { ok: true, appleRevoked: false }, [['apple_config_missing']]]
  ] as const) {
    const urls: string[] = []
    const send = (async (url: string) => {
      urls.push(url)
      return Response.json({ id: 'user-1', identities })
    }) as unknown as typeof fetch
    const lines: unknown[][] = []
    const original = console.error
    console.error = (...line) => { lines.push(line) }
    try {
      const response = await handleDeleteAccount(
        post('jwt', { appleAuthorizationCode: 'code' }), accountDeps((name) => supabase[name], send)
      )
      assert.deepEqual(await response.json(), answer)
    } finally {
      console.error = original
    }
    assert.deepEqual(lines, logged)
    assert.deepEqual(urls, [`${URL}/auth/v1/user`, `${URL}/auth/v1/admin/users/user-1`])
  }
})

Deno.test('with the Apple secrets, the phone\'s code reaches Apple and is checked against the linked account', async () => {
  const env: Record<string, string> = {
    SUPABASE_URL: URL, SUPABASE_SERVICE_ROLE_KEY: KEY, APPLE_TEAM_ID: 'TEAM123456', APPLE_KEY_ID: 'KEY1234567',
    APPLE_CLIENT_ID: 'com.example.app', APPLE_PRIVATE_KEY: (await throwawayKey()).pem
  }
  const calls: { url: string; body: string }[] = []
  const send = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body) })
    return Response.json({
      id: 'user-1', identities: [{ id: 'apple-sub', provider: 'apple' }],
      id_token: idToken({ sub: 'apple-sub', aud: 'com.example.app' }), refresh_token: 'refresh'
    })
  }) as unknown as typeof fetch
  const response = await handleDeleteAccount(post('jwt', { appleAuthorizationCode: 'the-code' }), accountDeps((name) => env[name], send))
  assert.deepEqual(await response.json(), { ok: true, appleRevoked: true })
  assert.deepEqual(calls.map((call) => call.url), [
    `${URL}/auth/v1/user`, 'https://appleid.apple.com/auth/token', 'https://appleid.apple.com/auth/revoke',
    `${URL}/auth/v1/admin/users/user-1`
  ])
  assert.equal(new URLSearchParams(calls[1].body).get('code'), 'the-code')
})

async function assertUnknown(fetchImpl: typeof fetch) {
  let response: Response
  try {
    response = await handleDeleteAccount(post('jwt'), depsWith(fetchImpl))
  } catch (error) {
    assert.fail(`GET /user threw instead of returning unknown JSON: ${error}`)
  }
  assert.equal(response.status, 500)
  assert.deepEqual(await response.json(), { ok: false, failure: 'unknown' })
}

function post(token: string, body?: unknown): Request {
  return new Request('http://local/delete-account', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
}

function statusFetch(status: number): typeof fetch {
  return async () => new Response(null, { status })
}

function jsonFetch(status: number, body: unknown): typeof fetch {
  return async () => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

function depsFor(status: number): DeleteAccountDeps {
  return depsWith(statusFetch(status))
}

function depsWith(fetchImpl: typeof fetch): DeleteAccountDeps {
  return {
    authAdmin: {
      getUser: (token) => loadUser(URL, KEY, token, fetchImpl),
      async deleteUser() {
        return { ok: true }
      }
    },
    db: { async deleteCallerRows() {} },
    async revokeApple() {
      throw new Error('Apple must not be called')
    },
    log() {}
  }
}
