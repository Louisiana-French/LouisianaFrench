import { type Env, revokeApple } from './apple.ts'
import { type DeleteAccountDeps, type GetUserResult } from './handler.ts'

export function accountDeps(
  env: Env = (name) => Deno.env.get(name),
  send: typeof fetch = fetch
): DeleteAccountDeps {
  const url = required(env, 'SUPABASE_URL')
  const serviceRoleKey = required(env, 'SUPABASE_SERVICE_ROLE_KEY')
  return {
    authAdmin: {
      getUser: (token) => loadUser(url, serviceRoleKey, token, send),
      deleteUser: (id) => removeUser(url, serviceRoleKey, id, send)
    },
    db: {
      async deleteCallerRows() {
        // public.profiles, public.xp_events and auth.identities cascade from auth.users.
      }
    },
    revokeApple: (code, appleSub) => revokeApple(code, appleSub, { env, fetch: send }),
    log: (reason) => console.error(reason)
  }
}

export function classifyGetUserStatus(
  status: number,
  errorCode: string | null
): 'invalid' | 'absent' | 'unavailable' {
  if (status === 403 && errorCode === 'user_not_found') return 'absent'
  if (status === 401 || status === 403) return 'invalid'
  return 'unavailable'
}

export async function loadUser(
  url: string,
  serviceRoleKey: string,
  token: string,
  fetchImpl: typeof fetch = fetch
): Promise<GetUserResult> {
  const response = await fetchImpl(`${url}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: serviceRoleKey }
  })
  if (!response.ok) {
    const errorCode = response.status === 403 ? await errorCodeOf(response) : null
    if (response.status !== 403) await drain(response)
    return { kind: classifyGetUserStatus(response.status, errorCode) }
  }
  const body = await response.json() as { id?: unknown; identities?: unknown }
  if (typeof body.id !== 'string' || body.id.length === 0) return { kind: 'invalid' }
  const appleSub = appleSubOf(body.identities)
  return { kind: 'user', user: appleSub ? { id: body.id, appleSub } : { id: body.id } }
}

// Supabase Auth sends an identity's provider_id as "id".
function appleSubOf(identities: unknown): string | null {
  if (!Array.isArray(identities)) return null
  const apple = identities.find((identity) => identity?.provider === 'apple')
  return typeof apple?.id === 'string' && apple.id ? apple.id : null
}

async function removeUser(url: string, serviceRoleKey: string, id: string, send: typeof fetch) {
  const response = await send(`${url}/auth/v1/admin/users/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${serviceRoleKey}`, apikey: serviceRoleKey }
  })
  await drain(response)
  if (response.status === 404) return { ok: false as const, absent: true }
  if (!response.ok) return { ok: false as const }
  return { ok: true as const }
}

function required(env: Env, name: string): string {
  const value = env(name)
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

async function errorCodeOf(response: Response): Promise<string | null> {
  try {
    const body = await response.json()
    if (!body || typeof body !== 'object') return null
    const code = (body as { error_code?: unknown }).error_code
    return typeof code === 'string' ? code : null
  } catch {
    return null
  }
}

function drain(response: Response) {
  return response.body?.cancel().catch(() => undefined)
}
