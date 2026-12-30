import assert from 'node:assert/strict'
import type { AppleOutcome } from './apple.ts'
import { handleDeleteAccount, type DeleteAccountDeps, type GetUserResult, type VerifiedUser } from './handler.ts'

const emailUser: VerifiedUser = { id: 'user-from-jwt' }
const appleUser: VerifiedUser = { id: 'user-from-jwt', appleSub: 'apple-sub' }

Deno.test('a missing or invalid token is 401 notSignedIn and deletes nothing', async () => {
  const missing = harness({ kind: 'user', user: emailUser })
  const noHeader = await handleDeleteAccount(post(), missing.deps)
  assert.equal(noHeader.status, 401)
  assert.deepEqual(await noHeader.json(), { ok: false, failure: 'notSignedIn' })
  assert.deepEqual(missing.calls.getUser, [])
  assert.deepEqual(missing.calls.deleted, [])

  const blank = harness({ kind: 'user', user: emailUser })
  const emptyBearer = await handleDeleteAccount(post(''), blank.deps)
  assert.equal(emptyBearer.status, 401)
  assert.deepEqual(await emptyBearer.json(), { ok: false, failure: 'notSignedIn' })
  assert.deepEqual(blank.calls.getUser, [])

  const invalid = harness({ kind: 'invalid' })
  const bad = await handleDeleteAccount(post('not-a-jwt'), invalid.deps)
  assert.equal(bad.status, 401)
  assert.deepEqual(await bad.json(), { ok: false, failure: 'notSignedIn' })
  assert.deepEqual(invalid.calls.getUser, ['not-a-jwt'])
  assert.deepEqual(invalid.calls.deleted, [])
  assert.deepEqual(invalid.calls.rows, [])
})

Deno.test('an email user is deleted from the verified id', async () => {
  const harnessed = harness({ kind: 'user', user: emailUser })
  const response = await handleDeleteAccount(post('good-token'), harnessed.deps)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
  assert.deepEqual(harnessed.calls.rows, ['user-from-jwt'])
  assert.deepEqual(harnessed.calls.deleted, ['user-from-jwt'])
  assert.ok(harnessed.calls.order.indexOf('rows') < harnessed.calls.order.indexOf('delete'))
})

Deno.test('an admin delete failure is unknown and does not claim success', async () => {
  const harnessed = harness({ kind: 'user', user: emailUser }, { deleteOk: false })
  const response = await handleDeleteAccount(post('good-token'), harnessed.deps)
  const body = await response.json()
  assert.equal(response.status, 500)
  assert.deepEqual(body, { ok: false, failure: 'unknown' })
  assert.deepEqual(harnessed.calls.rows, ['user-from-jwt'])
  assert.equal(JSON.stringify(body).includes('partial'), false)
})

Deno.test('a second call after the user is gone is ok and does not delete again', async () => {
  let gone = false
  const calls = { deleted: [] as string[] }
  const deps: DeleteAccountDeps = {
    authAdmin: {
      async getUser() {
        if (gone) return { kind: 'absent' }
        return { kind: 'user', user: emailUser }
      },
      async deleteUser(id) {
        calls.deleted.push(id)
        gone = true
        return { ok: true }
      }
    },
    db: { async deleteCallerRows() {} },
    revokeApple: noApple,
    log() {}
  }
  const first = await handleDeleteAccount(post('good-token'), deps)
  const second = await handleDeleteAccount(post('good-token'), deps)
  assert.equal(first.status, 200)
  assert.deepEqual(await first.json(), { ok: true })
  assert.equal(second.status, 200)
  assert.deepEqual(await second.json(), { ok: true })
  assert.deepEqual(calls.deleted, ['user-from-jwt'])
})

Deno.test('the user id is the verified user, never the body', async () => {
  const harnessed = harness({ kind: 'user', user: emailUser })
  const response = await handleDeleteAccount(
    post('good-token', { userId: 'from-body', id: 'also-from-body', sub: 'from-body' }),
    harnessed.deps
  )
  assert.equal(response.status, 200)
  assert.deepEqual(harnessed.calls.getUser, ['good-token'])
  assert.deepEqual(harnessed.calls.rows, ['user-from-jwt'])
  assert.deepEqual(harnessed.calls.deleted, ['user-from-jwt'])
})

Deno.test('an auth delete that finds the user already gone is ok', async () => {
  const harnessed = harness({ kind: 'user', user: emailUser }, { deleteAbsent: true })
  const response = await handleDeleteAccount(post('good-token'), harnessed.deps)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
})

Deno.test('a row delete failure is unknown and does not delete the auth user', async () => {
  const harnessed = harness({ kind: 'user', user: emailUser })
  harnessed.deps.db.deleteCallerRows = async () => {
    throw new Error('database')
  }
  const response = await handleDeleteAccount(post('good-token'), harnessed.deps)
  assert.equal(response.status, 500)
  assert.deepEqual(await response.json(), { ok: false, failure: 'unknown' })
  assert.deepEqual(harnessed.calls.deleted, [])
})

Deno.test('only POST is accepted', async () => {
  const harnessed = harness({ kind: 'user', user: emailUser })
  const response = await handleDeleteAccount(
    new Request('http://local/delete-account', { method: 'GET', headers: { Authorization: 'Bearer good-token' } }),
    harnessed.deps
  )
  assert.equal(response.status, 405)
  assert.deepEqual(await response.json(), { ok: false, failure: 'unknown' })
  assert.deepEqual(harnessed.calls.getUser, [])
  assert.deepEqual(harnessed.calls.deleted, [])
})

Deno.test('a learner without Apple is deleted without a call to Apple, whatever the body says', async () => {
  const harnessed = harness({ kind: 'user', user: emailUser })
  const response = await handleDeleteAccount(post('good-token', { appleAuthorizationCode: 'code' }), harnessed.deps)
  assert.deepEqual(await response.json(), { ok: true })
  assert.deepEqual(harnessed.calls.revoked, [])
})

Deno.test('a learner with Apple must sign in with Apple again first', async () => {
  for (const body of [undefined, {}, [], { appleAuthorizationCode: '' }, { appleAuthorizationCode: 7 }, { appleReauth: 'no' }]) {
    const harnessed = harness({ kind: 'user', user: appleUser })
    const response = await handleDeleteAccount(post('good-token', body), harnessed.deps)
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { ok: false, failure: 'appleReauthRequired' })
    assert.deepEqual(harnessed.calls.order, ['getUser'])
  }
})

Deno.test('with an Apple code the access is revoked, then the account is deleted', async () => {
  const harnessed = harness({ kind: 'user', user: appleUser }, { apple: { kind: 'revoked' } })
  const response = await handleDeleteAccount(post('good-token', { appleAuthorizationCode: 'code' }), harnessed.deps)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true, appleRevoked: true })
  assert.deepEqual(harnessed.calls.revoked, [['code', 'apple-sub']])
  assert.deepEqual(harnessed.calls.order, ['getUser', 'revoke', 'rows', 'delete'])
  assert.deepEqual(harnessed.calls.logged, [])

  const gone = harness({ kind: 'user', user: appleUser }, { apple: { kind: 'revoked' }, deleteAbsent: true })
  const answer = await handleDeleteAccount(post('good-token', { appleAuthorizationCode: 'code' }), gone.deps)
  assert.deepEqual(await answer.json(), { ok: true, appleRevoked: true })
})

Deno.test('a code from another Apple account deletes nothing', async () => {
  const harnessed = harness({ kind: 'user', user: appleUser }, { apple: { kind: 'mismatch' } })
  const response = await handleDeleteAccount(post('good-token', { appleAuthorizationCode: 'code' }), harnessed.deps)
  assert.equal(response.status, 403)
  assert.deepEqual(await response.json(), { ok: false, failure: 'appleReauthRequired' })
  assert.deepEqual(harnessed.calls.order, ['getUser', 'revoke'])
  assert.deepEqual(harnessed.calls.logged, [])
})

Deno.test('a failure at Apple still deletes the account, says so and logs only the reason', async () => {
  const failures: [AppleOutcome | Error, string][] = [
    [{ kind: 'failed', reason: 'apple_config_missing' }, 'apple_config_missing'],
    [{ kind: 'failed', reason: 'apple_exchange_failed' }, 'apple_exchange_failed'],
    [new Error('code user-from-jwt'), 'apple_revoke_failed']
  ]
  for (const [apple, reason] of failures) {
    const harnessed = harness({ kind: 'user', user: appleUser }, { apple })
    const response = await handleDeleteAccount(post('good-token', { appleAuthorizationCode: 'code' }), harnessed.deps)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true, appleRevoked: false })
    assert.deepEqual(harnessed.calls.deleted, ['user-from-jwt'])
    assert.deepEqual(harnessed.calls.logged, [reason])
  }
})

Deno.test('a phone that cannot show Apple sign-in can still delete the account', async () => {
  const harnessed = harness({ kind: 'user', user: appleUser })
  const response = await handleDeleteAccount(post('good-token', { appleReauth: 'unavailable' }), harnessed.deps)
  assert.deepEqual(await response.json(), { ok: true, appleRevoked: false })
  assert.deepEqual(harnessed.calls.order, ['getUser', 'rows', 'delete'])
  assert.deepEqual(harnessed.calls.logged, [])
})

Deno.test('an Apple learner whose delete fails is not told it worked', async () => {
  const harnessed = harness({ kind: 'user', user: appleUser }, { apple: { kind: 'revoked' }, deleteOk: false })
  const response = await handleDeleteAccount(post('good-token', { appleAuthorizationCode: 'code' }), harnessed.deps)
  assert.equal(response.status, 500)
  assert.deepEqual(await response.json(), { ok: false, failure: 'unknown' })
})

async function noApple(): Promise<never> {
  throw new Error('Apple must not be called')
}

function post(token?: string, body?: unknown): Request {
  const headers = new Headers()
  if (token !== undefined) headers.set('Authorization', `Bearer ${token}`)
  return new Request('http://local/delete-account', {
    method: 'POST',
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  })
}

function harness(verified: GetUserResult, options: { deleteOk?: boolean; deleteAbsent?: boolean; apple?: AppleOutcome | Error } = {}) {
  const calls = {
    getUser: [] as string[],
    rows: [] as string[],
    deleted: [] as string[],
    revoked: [] as string[][],
    logged: [] as string[],
    order: [] as string[]
  }
  const deps: DeleteAccountDeps = {
    authAdmin: {
      async getUser(token) {
        calls.getUser.push(token)
        calls.order.push('getUser')
        return verified
      },
      async deleteUser(id) {
        calls.deleted.push(id)
        calls.order.push('delete')
        if (options.deleteAbsent) return { ok: false, absent: true }
        if (options.deleteOk === false) return { ok: false }
        return { ok: true }
      }
    },
    db: {
      async deleteCallerRows(userId) {
        calls.rows.push(userId)
        calls.order.push('rows')
      }
    },
    async revokeApple(code, appleSub) {
      calls.revoked.push([code, appleSub])
      calls.order.push('revoke')
      if (!options.apple) return noApple()
      if (options.apple instanceof Error) throw options.apple
      return options.apple
    },
    log(reason) {
      calls.logged.push(reason)
    }
  }
  return { deps, calls }
}
