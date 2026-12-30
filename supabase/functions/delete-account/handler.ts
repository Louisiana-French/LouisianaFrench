import type { AppleOutcome, AppleReason } from './apple.ts'

export type DeleteFailure = 'notSignedIn' | 'appleReauthRequired' | 'unknown'
export type DeleteAccountResult = { ok: true; appleRevoked?: boolean } | { ok: false; failure: DeleteFailure }

export type VerifiedUser = {
  id: string
  // The Apple account linked to this learner, if any.
  appleSub?: string
}

export type GetUserResult =
  | { kind: 'user'; user: VerifiedUser }
  | { kind: 'invalid' }
  | { kind: 'absent' }
  | { kind: 'unavailable' }

export type DeleteUserResult = { ok: true } | { ok: false; absent?: boolean }

export type DeleteAccountDeps = {
  authAdmin: {
    getUser(token: string): Promise<GetUserResult>
    deleteUser(id: string): Promise<DeleteUserResult>
  }
  db: {
    deleteCallerRows(userId: string): Promise<void>
  }
  revokeApple(code: string, appleSub: string): Promise<AppleOutcome>
  log(reason: AppleReason): void
}

export async function handleDeleteAccount(request: Request, deps: DeleteAccountDeps): Promise<Response> {
  if (request.method !== 'POST') return respond(405, { ok: false, failure: 'unknown' })
  const token = bearer(request)
  if (!token) return respond(401, { ok: false, failure: 'notSignedIn' })

  let verified: GetUserResult
  try {
    verified = await deps.authAdmin.getUser(token)
  } catch {
    return respond(500, { ok: false, failure: 'unknown' })
  }
  if (verified.kind === 'invalid') return respond(401, { ok: false, failure: 'notSignedIn' })
  if (verified.kind === 'unavailable') return respond(500, { ok: false, failure: 'unknown' })
  if (verified.kind === 'absent') return respond(200, { ok: true })

  const { appleSub } = verified.user
  let appleRevoked: boolean | undefined
  if (appleSub) {
    const proof = await appleProof(request)
    if (!proof) return respond(400, { ok: false, failure: 'appleReauthRequired' })
    appleRevoked = false
    if (proof !== 'unavailable') {
      const outcome = await revokeSafely(deps, proof.code, appleSub)
      if (outcome.kind === 'mismatch') return respond(403, { ok: false, failure: 'appleReauthRequired' })
      // Apple being down must never keep an account alive. The app then shows how to finish by hand.
      if (outcome.kind === 'failed') deps.log(outcome.reason)
      appleRevoked = outcome.kind === 'revoked'
    }
  }
  const done: DeleteAccountResult = appleRevoked === undefined ? { ok: true } : { ok: true, appleRevoked }

  try {
    await deps.db.deleteCallerRows(verified.user.id)
  } catch {
    return respond(500, { ok: false, failure: 'unknown' })
  }

  let removed: DeleteUserResult
  try {
    removed = await deps.authAdmin.deleteUser(verified.user.id)
  } catch {
    return respond(500, { ok: false, failure: 'unknown' })
  }
  if (!removed.ok) {
    if (removed.absent) return respond(200, done)
    return respond(500, { ok: false, failure: 'unknown' })
  }
  return respond(200, done)
}

// The code only lets the function revoke. Who is deleted comes from the access token alone.
async function appleProof(request: Request): Promise<{ code: string } | 'unavailable' | null> {
  const body = await request.json().catch(() => null) as { appleAuthorizationCode?: unknown; appleReauth?: unknown } | null
  if (typeof body?.appleAuthorizationCode === 'string' && body.appleAuthorizationCode) return { code: body.appleAuthorizationCode }
  return body?.appleReauth === 'unavailable' ? 'unavailable' : null
}

function revokeSafely(deps: DeleteAccountDeps, code: string, appleSub: string): Promise<AppleOutcome> {
  return deps.revokeApple(code, appleSub).catch(() => ({ kind: 'failed', reason: 'apple_revoke_failed' }))
}

function respond(status: number, body: DeleteAccountResult): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function bearer(request: Request): string | null {
  const header = request.headers.get('authorization')
  if (!header) return null
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim())
  return match?.[1] ?? null
}
