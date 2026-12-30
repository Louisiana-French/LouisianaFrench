import type { AccountEvent, AuthResult, DeleteResult, Effect, Identity } from './accountMachine'
import { firstOf, type AccountConnector } from './accountConnector'

type Dispatch = (event: AccountEvent) => void
const unknownAuth: AuthResult = { ok: false, failure: 'unknown' }
const unknownDelete: DeleteResult = { ok: false, failure: 'unknown' }
type AuthEffect = Exclude<Effect, { run: 'signOut' } | { run: 'deleteAccount' } | { run: 'checkUsername' } | { run: 'setUsername' }>
const CHECK_WAIT_MS = 400
let usernameCheck = 0
let authRun = 0

export async function runAccountEffect(effect: Effect, connector: AccountConnector, dispatch: Dispatch, timeoutMs = 15000) {
  if (effect.run === 'checkUsername') {
    const mine = ++usernameCheck
    await new Promise((resolve) => setTimeout(resolve, CHECK_WAIT_MS))
    if (mine !== usernameCheck) return
    const result = await connector.checkUsername(effect.value).catch(() => ({ status: 'error' as const }))
    if (mine !== usernameCheck) return
    dispatch({ type: 'usernameChecked', value: effect.value, result })
    return
  }
  if (effect.run === 'setUsername') {
    const offline = { ok: false as const, reason: 'network' as const }
    const result = await firstOf(connector.setUsername(effect.name).catch(() => offline), timeoutMs)
    dispatch({ type: 'usernameSettled', result: result === 'timeout' ? offline : result })
    return
  }
  if (effect.run === 'signOut') {
    try { await connector.signOut() } catch { /* The learner still leaves this device. */ }
    dispatch({ type: 'signedOut' })
    return
  }
  if (effect.run === 'deleteAccount') {
    const settle = (result: DeleteResult) => dispatch({ type: 'deleteSettled', result })
    settle(await deleteAccount(connector, effect.id, timeoutMs, settle).catch(() => unknownDelete))
    return
  }
  const mine = ++authRun
  const work = callAuth(effect, connector).catch(() => unknownAuth)
  // Everything that opens or changes a session has its own time limit, in the connector.
  const sendsEmail = effect.run === 'sendReset' || effect.run === 'sendConfirm'
  const result = sendsEmail ? await firstOf(work, timeoutMs) : await work
  // The answer to an older form must not settle the one that waits now.
  if (mine !== authRun) return
  dispatch({ type: 'authSettled', result: result === 'timeout' ? { ok: false, failure: 'network' } : result })
}

// The time limit is for the server alone: the learner may take a while on Apple's sheet.
async function deleteAccount(connector: AccountConnector, id: string, timeoutMs: number, onLate: (result: DeleteResult) => void): Promise<DeleteResult> {
  let proof = await connector.appleProof()
  for (;;) {
    if (proof === 'cancelled') return { ok: false, failure: 'cancelled' }
    if (proof === 'offline') return { ok: false, failure: 'network' }
    const work = connector.deleteAccount(id, proof).catch(() => unknownDelete)
    const result = await firstOf(work, timeoutMs)
    if (result === 'timeout') {
      void work.then((late) => { if (late.ok || late.failure === 'replaced') onLate(late) })
      return { ok: false, failure: 'network' }
    }
    if (result.ok || result.failure !== 'appleReauthRequired' || proof === 'unavailable') return result
    // The sheet confirms the Apple Account of this phone. When the learner's is another one, no sheet can
    // confirm it, and the account goes without: the app then shows how to finish with Apple by hand.
    proof = proof ? 'unavailable' : await connector.appleProof(true)
  }
}

export function openAccount(identity: Identity | null, dispatch: Dispatch) {
  dispatch({ type: 'opened', identity })
}

async function callAuth(effect: AuthEffect, connector: AccountConnector): Promise<AuthResult> {
  switch (effect.run) {
    case 'signIn': return connector.signIn(effect.email, effect.password)
    case 'signUp': return connector.signUp(effect.email, effect.password, effect.username)
    case 'signInWithProvider': return connector.signInWithProvider(effect.provider)
    case 'sendReset': return connector.sendReset(effect.email)
    case 'sendConfirm': return connector.sendConfirm(effect.email)
    case 'updatePassword': return connector.updatePassword(effect.password)
    default: {
      const unreachable: never = effect
      return unreachable
    }
  }
}
