import {
  asProvider, type AccountEvent, type AuthFailure, type AuthResult, type DeleteResult, type Identity, type OAuthProvider,
  type Provider, type SubmitFailure
} from './accountMachine'
import type { AppleSignIn } from './appleSignIn'
import { checkUsername as askUsername, loadProfileRead, setUsername as saveUsername, type SetUsernameResult } from '../identity/username'
import { parseAuthUrl, type LinkEmail } from './authLink'

const BY_CODE: Record<string, AuthFailure> = {
  invalid_credentials: 'wrongCredentials', invalid_grant: 'wrongCredentials',
  email_not_confirmed: 'emailNotConfirmed', user_already_exists: 'emailTaken', email_exists: 'emailTaken',
  weak_password: 'weakPassword', over_request_rate_limit: 'rateLimited', over_email_send_rate_limit: 'rateLimited'
}

// The code in a link works once, for a short time, and only on the phone that asked for the email.
const LINK_ENDED = new Set([
  'flow_state_not_found', 'flow_state_expired', 'bad_code_verifier', 'pkce_code_verifier_not_found'
])

type User = {
  id?: string; email?: string; app_metadata?: { provider?: string }; user_metadata?: { requested_username?: unknown }
  identities?: { id?: string; provider?: string }[]
}
type AuthError = { code?: string; message?: string }
type InvokeError = AuthError & {
  name?: string
  context?: { status?: number; json?: () => Promise<unknown> }
}
type DeleteBody = { ok: true; appleRevoked?: boolean } | { ok: false; failure: 'notSignedIn' | 'unknown' | 'appleReauthRequired' }
// What the server needs from a learner with Apple before it deletes. 'unavailable': this phone can't ask Apple.
export type AppleProof = { code: string } | 'unavailable' | null
type AuthCall = {
  data?: { session?: { user?: User | null } | null; user?: User | null; url?: string } | null
  error?: AuthError | null
}
type Browser = (url: string) => Promise<{ url: string } | null>
// Ends requests whose answer must no longer change the session.
type Requests = { stop(secret: string): void; refuse(secret: string): void }
// The session as this phone keeps it, in seconds like supabase-js.
type StoredSession = { read(): Promise<{ expires_at?: number } | null>; forget(): Promise<void> }
// supabase-js renews a session this long before its end.
const RENEWAL_MARGIN_MS = 90 * 1000
const PROFILE_LIMIT_MS = 5000

export type AccountClient = {
  auth: {
    signInWithPassword(input: { email: string; password: string }): Promise<AuthCall>
    signUp(input: {
      email: string; password: string; options?: { data: { requested_username: string } }
    }): Promise<AuthCall>
    resetPasswordForEmail(email: string, options: { redirectTo: string }): Promise<{ error?: AuthError | null }>
    resend(input: { type: 'signup'; email: string }): Promise<{ error?: AuthError | null }>
    updateUser(input: { password: string }): Promise<AuthCall>
    signInWithOAuth(input: { provider: 'google'; options: { redirectTo: string; skipBrowserRedirect: boolean } }): Promise<AuthCall>
    signInWithIdToken(input: { provider: 'apple'; token: string; nonce: string }): Promise<AuthCall>
    exchangeCodeForSession(code: string): Promise<AuthCall>
    getSession(): Promise<{
      data?: { session?: { access_token?: string; user?: User | null } | null } | null; error?: AuthError | null
    }>
    signOut(input: { scope: 'local' }): Promise<{ error?: AuthError | null }>
    mfa?: {
      // How this session began. supabase-js reads it from the access token on the phone.
      getAuthenticatorAssuranceLevel(): Promise<{ data: { currentAuthenticationMethods: ({ method: string } | string)[] } | null }>
    }
  }
  functions: {
    invoke(
      name: 'delete-account',
      options: {
        method: 'POST'; headers: { Authorization: string }
        body?: { appleAuthorizationCode: string } | { appleReauth: 'unavailable' }
      }
    ): Promise<{ data: DeleteBody | null; error: InvokeError | null }>
  }
  rpc?: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>
  from?: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        maybeSingle: () => Promise<{ data: unknown; error?: AuthError | null }>
      }
    }
  }
}

export function mapAuthFailure(error: AuthError | null | undefined): AuthFailure {
  if (!error) return 'unknown'
  if (error.code && BY_CODE[error.code]) return BY_CODE[error.code]
  const raw = String(error.message || '')
  if (/com\.westleysturhan\.louisianafrench|code=|error_description/i.test(raw)) return 'unknown'
  if (/invalid login credentials/i.test(raw)) return 'wrongCredentials'
  if (/already registered|already exists/i.test(raw)) return 'emailTaken'
  if (/not confirmed/i.test(raw)) return 'emailNotConfirmed'
  if (/weak/i.test(raw)) return 'weakPassword'
  if (/rate limit/i.test(raw)) return 'rateLimited'
  if (/network|fetch|timeout/i.test(raw)) return 'network'
  if (/unavailable/i.test(raw)) return 'unavailable'
  return 'unknown'
}

function hasRpc(client: AccountClient | null | undefined): client is AccountClient & {
  rpc: NonNullable<AccountClient['rpc']>
} {
  return typeof client?.rpc === 'function'
}
function fail(error: AuthError | null | undefined): AuthResult {
  return { ok: false, failure: mapAuthFailure(error) }
}
function oauthFail(error: AuthError | null | undefined): AuthResult {
  return { ok: false, failure: mapAuthFailure(error) === 'network' ? 'network' : 'oauthFailed' }
}
async function setName(client: AccountClient | null, name: string): Promise<SetUsernameResult> {
  if (!hasRpc(client)) return { ok: false, reason: 'network' }
  return saveUsername((fn, args) => client.rpc(fn, args), name)
}
async function signedIn(client: AccountClient, user: User | null | undefined, fallback: Provider, typed: string | null = null): Promise<AuthResult> {
  if (!user?.id) return { ok: false, failure: 'unknown' }
  const known = user.app_metadata?.provider
  const provider = known ? asProvider(known) : fallback
  const profile = await loadProfileRead(client, user.id)
  const identity = { id: user.id, email: user.email || '', username: profile.username, provider }
  const result = { ok: true as const, profileRead: profile.ok, identity }
  // A sign-up that waits for its email has no session to save the username with, so the name waits in the account.
  const waiting = profile.ok && profile.username === null ? user.user_metadata?.requested_username : null
  const name = typed || waiting
  if (typeof name !== 'string' || !name) return result
  const asked = await firstOf(setName(client, name), PROFILE_LIMIT_MS)
  const saved = asked === 'timeout' ? { ok: false as const, reason: 'network' as const } : asked
  if (!saved.ok) return { ...result, usernameFailed: saved, requestedUsername: name }
  return { ...result, identity: { ...identity, username: saved.username } }
}

function statusOf(error: InvokeError | null | undefined): number | null {
  const status = error?.context?.status
  return typeof status === 'number' ? status : null
}

async function readDeleteBody(error: InvokeError | null): Promise<DeleteBody | null> {
  const read = error?.context?.json
  if (!read) return null
  try {
    return asDeleteBody(await read.call(error.context))
  } catch {
    return null
  }
}

function asDeleteBody(value: unknown): DeleteBody | null {
  if (!value || typeof value !== 'object') return null
  const body = value as { ok?: unknown; failure?: unknown; appleRevoked?: unknown }
  if (body.ok === true) return typeof body.appleRevoked === 'boolean' ? { ok: true, appleRevoked: body.appleRevoked } : { ok: true }
  if (body.ok === false && (body.failure === 'notSignedIn' || body.failure === 'unknown' || body.failure === 'appleReauthRequired')) {
    return { ok: false, failure: body.failure }
  }
  return null
}

function isNetwork(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const named = error as { name?: string; message?: string }
  if (named.name === 'FunctionsFetchError' || named.name === 'AuthRetryableFetchError') return true
  return mapAuthFailure({ message: named.message }) === 'network'
}

function isAuthError(error: unknown): error is AuthError {
  return !!error && typeof error === 'object'
}

export function firstOf<T>(work: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), ms)
  })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

function caught(work: Promise<AuthCall>): Promise<AuthCall> {
  return work.catch((error: unknown) => ({ error: isAuthError(error) ? error : { message: 'unknown' } }))
}

const REPLACED: DeleteResult = { ok: false, failure: 'replaced', identity: null }

async function invokeDelete(client: AccountClient | null, id: string, proof: AppleProof): Promise<DeleteResult> {
  if (!client) return { ok: false, failure: 'notSignedIn' }
  try {
    const session = await client.auth.getSession()
    const token = session.data?.session?.access_token
    // Without network there is no token once it has run out, but the learner is still signed in.
    if (!token) return { ok: false, failure: isNetwork(session.error) ? 'network' : 'notSignedIn' }
    // The server deletes whoever the token belongs to, so it must belong to the learner who confirmed.
    if (session.data?.session?.user?.id !== id) return REPLACED
    const invoked = await client.functions.invoke('delete-account', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      ...(proof ? { body: proof === 'unavailable' ? { appleReauth: proof } : { appleAuthorizationCode: proof.code } } : {})
    })
    const body = asDeleteBody(invoked.data) ?? await readDeleteBody(invoked.error)
    if (body?.ok) return body
    if (body && !body.ok) return { ok: false, failure: body.failure }
    if (statusOf(invoked.error) === 401) return { ok: false, failure: 'notSignedIn' }
    if (isNetwork(invoked.error)) return { ok: false, failure: 'network' }
    return { ok: false, failure: 'unknown' }
  } catch (error) {
    return { ok: false, failure: isNetwork(error) ? 'network' : 'unknown' }
  }
}

function openedBy(result: AuthResult): AccountEvent | null {
  if (!result.ok || !('identity' in result)) return null
  const { identity, profileRead, usernameFailed, requestedUsername } = result
  return { type: 'opened', identity, profileRead, usernameFailed, requestedUsername }
}

async function linkFailed(client: AccountClient, failure: SubmitFailure, resend?: LinkEmail): Promise<AccountEvent> {
  // An old confirm link needs no message when it already did its work here.
  if (resend !== 'passwordReset' && failure !== 'network') {
    const user = (await client.auth.getSession().catch(() => null))?.data?.session?.user
    const opened = openedBy(await signedIn(client, user, 'email'))
    if (opened) return opened
  }
  return resend ? { type: 'linkFailed', failure, resend } : { type: 'linkFailed', failure }
}

function exchangeFailed(client: AccountClient, kind: 'oauth' | 'recovery' | 'confirmed', error: AuthError | null | undefined) {
  const failure = mapAuthFailure(error)
  // supabase-js deletes the key that the link needs after any failed exchange, so a second tap can't work.
  if (kind === 'recovery') return linkFailed(client, failure === 'network' ? 'linkOffline' : 'linkExpired', 'passwordReset')
  if (LINK_ENDED.has(error?.code ?? '')) return linkFailed(client, 'linkExpired')
  return linkFailed(client, failure === 'oauthCancelled' ? 'unknown' : failure)
}

export function createAccountConnector({
  client,
  openBrowser,
  apple,
  requests,
  stored,
  timeoutMs = 15000,
  redirectTo,
  onIdentity = () => {}
}: {
  client: AccountClient | null
  openBrowser?: Browser
  apple?: AppleSignIn
  requests?: Requests
  stored?: StoredSession
  timeoutMs?: number
  redirectTo: string
  onIdentity?: (next: Identity | null | ((previous: Identity | null) => Identity | null)) => void
}) {
  const unavailable: AuthResult = { ok: false, failure: 'unavailable' }
  let attempt = 0
  let succeeded = 0
  let signedOutThrough = 0
  let sessionsEnded = 0
  let oauthInFlight = false
  let deletesOpen = 0
  let onLate: (event: AccountEvent) => void = () => {}
  // How to give up each request that can still change the session, by attempt.
  const waiting = new Map<number, () => void>()
  let signedOut = false
  function giveUpBefore(id: number) {
    for (const [older, giveUp] of [...waiting]) if (older < id) giveUp()
  }
  function beginAttempt() {
    attempt += 1
    return attempt
  }
  // A new way in gives up the ones before it. A link does so only once it works.
  function beginOnly() {
    const mine = beginAttempt()
    giveUpBefore(mine)
    return mine
  }
  function noteSuccess(id: number) {
    if (id > succeeded) succeeded = id
  }
  function orphaned(id: number) {
    return !(succeeded > id)
  }
  function settleLate<R>(pending: Promise<R>, mine: number, hasUser: (result: R) => boolean, leave?: AccountEvent) {
    void pending.then((result) => {
      if (!hasUser(result) || !orphaned(mine) || !client) return
      // A late link or Google exchange signs out its own new session, not the one in-flight saves read.
      if (leave) signedOutThrough = attempt
      void client.auth.signOut({ scope: 'local' }).catch(() => undefined).then(() => {
        onIdentity(null)
        if (!leave) return
        // The session stays stored until the logout request returns, so a save started meanwhile read it.
        signedOutThrough = attempt
        onLate(leave)
      })
    })
  }
  // The time limit is for this request alone, so a slow profile can't make a sign-in late.
  async function openSession(work: Promise<AuthCall>, mine: number, giveUp: () => void): Promise<AuthCall | 'timeout'> {
    waiting.set(mine, giveUp)
    const pending = caught(work)
    void pending.then(() => waiting.delete(mine))
    const answer = await firstOf(pending, timeoutMs)
    if (answer === 'timeout') {
      giveUp()
      settleLate(pending, mine, (result) => !!result.data?.session?.user)
    } else if (answer.data?.session?.user) {
      giveUpBefore(mine)
      noteSuccess(mine)
    }
    return answer
  }
  function announce<T extends AuthResult>(result: T, mine: number): T {
    // Another way in can have opened its session while this one read the profile.
    if (mine === succeeded && result.ok && 'identity' in result) onIdentity(result.identity)
    return result
  }
  async function settleProvider(work: Promise<AuthCall>, mine: number, provider: OAuthProvider, secret: string): Promise<AuthResult> {
    const opened = await openSession(work, mine, () => requests?.refuse(secret))
    if (opened === 'timeout') return { ok: false, failure: 'network' }
    if (client && opened.data?.session?.user) return announce(await signedIn(client, opened.data.session.user, provider), mine)
    return mine === attempt ? oauthFail(opened.error) : { ok: false, failure: 'oauthCancelled' }
  }
  async function signInWithApple(): Promise<AuthResult> {
    if (!client || !apple) return unavailable
    const mine = beginOnly()
    let credential: Awaited<ReturnType<AppleSignIn['signIn']>>
    try {
      credential = await apple.signIn()
    } catch {
      return { ok: false, failure: 'oauthFailed' }
    }
    if (mine !== attempt || !credential) return { ok: false, failure: 'oauthCancelled' }
    return settleProvider(client.auth.signInWithIdToken({ provider: 'apple', ...credential }), mine, 'apple', credential.token)
  }
  // Without network, supabase-js can wait for ever for a session that ran out.
  async function sessionUser() {
    const session = client ? await firstOf(client.auth.getSession().catch(() => null), timeoutMs) : null
    return session === 'timeout' ? null : session?.data?.session?.user ?? null
  }
  // `gone`: the server has nothing left to sign out, and someone else can sign in while it answers.
  async function endLocalSession(gone = false) {
    sessionsEnded += 1
    signedOut = true
    const session = await stored?.read()
    if (stored && (gone || (session?.expires_at ?? 0) * 1000 - Date.now() < RENEWAL_MARGIN_MS)) {
      // supabase-js would renew it first. Without network it then keeps it, and the learner stays signed in here.
      await stored.forget().catch(() => undefined)
    } else if (client) {
      try { await client.auth.signOut({ scope: 'local' }) } catch { /* The learner still leaves this device. */ }
    }
    onIdentity(null)
  }
  async function settleDelete(result: DeleteResult, id: string, proof: AppleProof): Promise<DeleteResult> {
    // Someone else can have signed in before a late answer. Their session stays, and the window shows them.
    const next = await sessionUser()
    if (client && next && next.id !== id) {
      const opened = await signedIn(client, next, 'email')
      return { ok: false, failure: 'replaced', identity: opened.ok && 'identity' in opened ? opened.identity : null }
    }
    if (result.ok || result.failure === 'notSignedIn') await endLocalSession(true)
    // The account was gone already, so nobody told Apple to forget the sign-in that this confirmation renewed.
    return result.ok && proof && result.appleRevoked === undefined ? { ok: true, appleRevoked: false } : result
  }
  return {
    async signIn(email: string, password: string): Promise<AuthResult> {
      if (!client) return unavailable
      const mine = beginOnly()
      const opened = await openSession(client.auth.signInWithPassword({ email, password }), mine, () => requests?.stop(password))
      if (opened === 'timeout') return { ok: false, failure: 'network' }
      if (opened.error || !opened.data?.session?.user) return fail(opened.error)
      return announce(await signedIn(client, opened.data.session.user, 'email'), mine)
    },
    async signUp(email: string, password: string, username: string | null): Promise<AuthResult> {
      if (!client) return unavailable
      const mine = beginOnly()
      const opened = await openSession(client.auth.signUp({
        email, password, ...(username ? { options: { data: { requested_username: username } } } : {})
      }), mine, () => requests?.stop(password))
      if (opened === 'timeout') return { ok: false, failure: 'network' }
      if (opened.error) return fail(opened.error)
      if (!opened.data?.session?.user) return { ok: true, pending: 'confirmSignUp' }
      return announce(await signedIn(client, opened.data.session.user, 'email', username), mine)
    },
    async sendReset(email: string): Promise<AuthResult> {
      if (!client) return unavailable
      const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: `${redirectTo}?type=recovery` })
      return error ? fail(error) : { ok: true, pending: 'passwordReset' }
    },
    async sendConfirm(email: string): Promise<AuthResult> {
      if (!client) return unavailable
      const { error } = await client.auth.resend({ type: 'signup', email })
      return error ? fail(error) : { ok: true, pending: 'confirmSignUp' }
    },
    async updatePassword(password: string): Promise<AuthResult> {
      if (!client) return unavailable
      const mine = beginOnly()
      waiting.set(mine, () => requests?.stop(password))
      const pending = caught(client.auth.updateUser({ password }))
      void pending.then(() => waiting.delete(mine))
      const updated = await firstOf(pending, timeoutMs)
      if (updated === 'timeout') {
        // The late save signs the recovery session out. Sign in can be dismissed.
        settleLate(pending, mine, (result) => !!(result.data?.user || result.data?.session?.user), { type: 'opened', identity: null, passwordSaved: true })
        return { ok: false, failure: 'network' }
      }
      const user = updated.data?.user || updated.data?.session?.user
      if (updated.error || !user) return fail(updated.error)
      if (mine <= signedOutThrough) {
        // supabase-js re-saves the session this save read, which the late sign-out ended.
        await endLocalSession()
        return { ok: false, failure: 'unknown' }
      }
      noteSuccess(mine)
      return announce(await signedIn(client, user, 'email'), mine)
    },
    async signInWithProvider(provider: string): Promise<AuthResult> {
      if (provider === 'apple') return signInWithApple()
      if (provider !== 'google') return { ok: false, failure: 'oauthFailed' }
      if (!client || !openBrowser) return unavailable
      const mine = beginOnly()
      const started = await firstOf(caught(client.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo, skipBrowserRedirect: true }
      })), timeoutMs)
      if (started === 'timeout') return { ok: false, failure: 'network' }
      if (started.error || !started.data?.url) return started.error ? oauthFail(started.error) : { ok: false, failure: 'oauthFailed' }
      let returned: { url: string } | null
      oauthInFlight = true
      try {
        returned = await openBrowser(started.data.url)
      } catch (error) {
        return isAuthError(error) ? oauthFail(error) : { ok: false, failure: 'oauthFailed' }
      } finally {
        oauthInFlight = false
      }
      if (mine !== attempt || !returned?.url) return { ok: false, failure: 'oauthCancelled' }
      const link = parseAuthUrl(returned.url, redirectTo)
      if (!('code' in link)) return { ok: false, failure: 'oauthFailed' }
      return settleProvider(client.auth.exchangeCodeForSession(link.code), mine, 'google', link.code)
    },
    // iOS only. Apple's button must not show where its sheet can't open.
    async appleAvailable(): Promise<boolean> {
      return !!client && !!apple && await apple.available()
    },
    async signOut() {
      await endLocalSession()
    },
    // supabase-js tells every open tab of the web app about these.
    sessionChanged(event: string) {
      if (event === 'SIGNED_IN') signedOut = false
      // A renewal that was being saved during Sign out brings the session back.
      if (event === 'TOKEN_REFRESHED' && signedOut) void stored?.forget().catch(() => undefined)
    },
    async setUsername(name: string): Promise<SetUsernameResult> {
      const ended = sessionsEnded
      const saved = await setName(client, name)
      // Someone else can have signed in before a slow answer.
      if (saved.ok && ended === sessionsEnded) onIdentity((previous) => previous && { ...previous, username: saved.username })
      return saved
    },
    async checkUsername(candidate: string) {
      if (!hasRpc(client)) return { status: 'error' as const }
      return askUsername((fn, args) => client.rpc(fn, args), candidate)
    },
    bind(listener: (event: AccountEvent) => void) {
      onLate = listener
    },
    async consumeAuthUrl(url: string): Promise<AccountEvent | null> {
      const link = parseAuthUrl(url, redirectTo)
      if ((link.kind === 'oauth' || link.kind === 'failed') && oauthInFlight) return null
      if (!client || link.kind === 'ignored') return null
      if (link.kind === 'expired') return linkFailed(client, 'linkExpired', link.email)
      if (link.kind === 'failed') return linkFailed(client, 'unknown')
      const mine = beginAttempt()
      const exchanged = await openSession(client.auth.exchangeCodeForSession(link.code), mine, () => requests?.refuse(link.code))
      // The learner has signed in another way since: this link has nothing left to say.
      if (succeeded > mine) return null
      if (exchanged === 'timeout') return exchangeFailed(client, link.kind, { message: 'timeout' })
      if (exchanged.error || !exchanged.data?.session?.user) return exchangeFailed(client, link.kind, exchanged.error)
      if (link.kind === 'recovery') {
        const ended = sessionsEnded
        void signedIn(client, exchanged.data.session.user, 'email').then((result) => {
          // The learner can leave Set new password before the profile is read.
          if (ended === sessionsEnded) announce(result, mine)
        })
        return { type: 'recoveryLinkOpened' }
      }
      const result = announce(await signedIn(client, exchanged.data.session.user, link.kind === 'oauth' ? 'google' : 'email'), mine)
      return openedBy(result) ?? { type: 'linkFailed', failure: 'unknown' }
    },
    // Signs out on this phone when the learner stopped the app from using their Apple account. True when it did.
    async checkAppleLink(): Promise<boolean> {
      if (!client || !apple) return false
      const identities = async () => (await client.auth.getSession())?.data?.session?.user?.identities ?? []
      const [link, ...others] = await identities()
      // Someone with another way in keeps it: Apple would say the same again after each new sign-in.
      if (link?.provider !== 'apple' || !link.id || others.length || !(await apple.available())) return false
      // A password that came through Forgot password is a way in too, but Supabase may not list it.
      const began = (await client.auth.mfa?.getAuthenticatorAssuranceLevel())?.data?.currentAuthenticationMethods ?? []
      if (!began.some((way) => (typeof way === 'string' ? way : way.method) === 'oauth')) return false
      if (!(await apple.stopped(link.id).catch(() => false))) return false
      // Deleting the account makes Apple say stopped too. That answer tells the learner more than a sign-out.
      // Someone else can also have signed in meanwhile.
      if ((await identities())[0]?.id !== link.id || deletesOpen) return false
      await endLocalSession()
      return true
    },
    onAppleRevoked(listener: () => void): () => void {
      return client && apple ? apple.onRevoked(listener) : () => {}
    },
    // Asks a learner with Apple to confirm on Apple's sheet. `required` asks even if this phone knows of no link.
    async appleProof(required = false): Promise<AppleProof | 'cancelled' | 'offline'> {
      // Without network this renews a session that ran out, and can wait for ever.
      const session = client ? await firstOf(client.auth.getSession(), timeoutMs) : null
      if (session === 'timeout') return 'offline'
      const user = session?.data?.session?.user
      const linked = user?.app_metadata?.provider === 'apple' || user?.identities?.some(({ provider }) => provider === 'apple')
      if (!linked && !required) return null
      try {
        if (!apple || !(await apple.available())) return 'unavailable'
        const code = await apple.authorize()
        return code ? { code } : 'cancelled'
      } catch {
        // Trouble at Apple must not keep an account alive.
        return 'unavailable'
      }
    },
    async deleteAccount(id: string, proof: AppleProof = null): Promise<DeleteResult> {
      deletesOpen += 1
      try {
        return await settleDelete(await invokeDelete(client, id, proof), id, proof)
      } finally {
        deletesOpen -= 1
      }
    }
  }
}

export type AccountConnector = ReturnType<typeof createAccountConnector>
