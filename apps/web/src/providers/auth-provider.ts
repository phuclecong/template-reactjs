import type { AuthActionResponse, AuthProvider } from "@refinedev/core"
import {
  forgotPassword as forgotPasswordRequest,
  googleLogin as googleLoginRequest,
  login,
  register,
  resetPassword as resetPasswordRequest,
} from "@/utils/auth-client"
import i18n from "@/utils/i18n"
import { roleIdsOf } from "@/utils/role-titles"
import type { components } from "@workspace/api/contract"
import type { PublicUser, RoleSummary } from "@workspace/api/service"

/** Request shapes come from the contract; consumers must not redeclare them. */
type ForgotPasswordRequest = components["schemas"]["ForgotPasswordRequest"]
type ResetPasswordRequest = components["schemas"]["ResetPasswordRequest"]

/**
 * Refine authProvider (ADR-0002, ADR-0003). Login/register/logout call the auth
 * transport (real backend when `VITE_API_URL` is set, otherwise the in-process
 * mock) and hold the returned access token in memory, mirrored to sessionStorage
 * so the session survives a reload. There is no server, so there is no signed
 * httpOnly cookie: sessionStorage (not localStorage) keeps the token scoped to
 * the current tab and is cleared when the tab closes.
 */

export interface SessionUser {
  id: string
  name: string
  email: string
  /** Every Role the User holds. This is the single source of Role identity. */
  roles: RoleSummary[]
}

/** The identity subset the app shell and sidebar render in the footer. */
export type ShellUser = Pick<SessionUser, "name" | "email" | "roles">

const SESSION_KEY = "auth.session"

interface PersistedSession {
  token: string
  user: SessionUser
}

function isRoleSummary(value: unknown): value is RoleSummary {
  if (typeof value !== "object" || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.id === "string" &&
    typeof candidate.title === "string" &&
    (candidate.status === "active" || candidate.status === "inactive")
  )
}

/** A non-empty Role set, the shape every session now stores. */
function isRoleSummaryArray(value: unknown): value is RoleSummary[] {
  return Array.isArray(value) && value.length > 0 && value.every(isRoleSummary)
}

/**
 * Reads the tab-scoped session. A session persisted before Role sets existed
 * carries a scalar `roleId`/`role` and no `roles` array; it is deliberately
 * rejected (never coerced) so the User is asked to sign in again rather than
 * have authorization derived from a stale scalar claim.
 */
function readPersistedSession(): PersistedSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PersistedSession>
    const user = parsed.user as Record<string, unknown> | undefined
    if (
      typeof parsed.token === "string" &&
      typeof user?.id === "string" &&
      typeof user.name === "string" &&
      typeof user.email === "string" &&
      isRoleSummaryArray(user.roles)
    ) {
      return parsed as PersistedSession
    }
    return null
  } catch {
    return null
  }
}

function writePersistedSession(token: string, user: SessionUser): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, user }))
  } catch {
    // Storage unavailable (private mode / quota) — keep the in-memory fallback.
  }
}

function clearPersistedSession(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY)
  } catch {
    // Ignore — the in-memory state is already cleared by the callers.
  }
}

const persisted = readPersistedSession()

let inMemoryToken: string | null = persisted?.token ?? null
let inMemoryUser: SessionUser | null = persisted?.user ?? null

export function getAuthToken(): string | null {
  return inMemoryToken
}

export function getAuthUser(): SessionUser | null {
  return inMemoryUser
}

export function resetAuthState(): void {
  inMemoryToken = null
  inMemoryUser = null
  clearPersistedSession()
}

export async function ensureAuthUser(): Promise<SessionUser | null> {
  return inMemoryUser
}

/**
 * Replaces the cached session User after a self-service profile change. The
 * fresh projection never mutates the previous object, and the access token is
 * preserved untouched; the persisted session is rewritten so a reload keeps the
 * new identity without re-authenticating.
 */
export function updateSessionUser(user: PublicUser): void {
  inMemoryUser = toSessionUser(user)
  if (inMemoryToken) writePersistedSession(inMemoryToken, inMemoryUser)
}

function isAuthResponse(body: unknown): body is {
  accessToken: string
  user: PublicUser
} {
  if (typeof body !== "object" || body === null) return false
  const candidate = body as Record<string, unknown>
  return (
    typeof candidate.accessToken === "string" &&
    typeof candidate.user === "object" &&
    candidate.user !== null
  )
}

function toSessionUser(user: PublicUser): SessionUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    roles: user.roles.map((role) => ({
      id: role.id,
      title: role.title,
      status: role.status,
    })),
  }
}

function toAuthResult(
  result: { status: number; body: unknown },
  errorMessage: string
): AuthActionResponse {
  if (result.status >= 400 || !isAuthResponse(result.body)) {
    return { success: false, error: new Error(errorMessage) }
  }
  inMemoryToken = result.body.accessToken
  inMemoryUser = toSessionUser(result.body.user)
  writePersistedSession(inMemoryToken, inMemoryUser)
  return { success: true, redirectTo: "/dashboard" }
}

/**
 * Builds a failed action error, preserving the API's stable `code` so callers
 * can tell e.g. an invalid/expired reset link from a rejected password, or an
 * email collision from an invalid Google token.
 */
function toErrorWithCode(
  result: { body: unknown },
  message: string
): AuthActionResponse {
  const body = result.body as { code?: unknown } | null
  const error = new Error(message) as Error & { code?: string }
  if (typeof body?.code === "string") error.code = body.code
  return { success: false, error }
}

/**
 * Turns a failed Google sign-in into a translated action error. The API's
 * stable `code` is preserved so the caller can distinguish an email collision
 * from an invalid token, while the user-visible message stays translated.
 */
function toGoogleError(result: { body: unknown }): AuthActionResponse {
  const body = result.body as { code?: unknown } | null
  const code = typeof body?.code === "string" ? body.code : undefined
  const message =
    code === "email_taken"
      ? i18n.t("google.emailTaken")
      : i18n.t("google.failed")
  return toErrorWithCode(result, message)
}

/** Turns a failed password-reset response into an action error. */
function toActionError(
  result: { body: unknown },
  fallback: string
): AuthActionResponse {
  const body = result.body as { message?: unknown } | null
  const message = typeof body?.message === "string" ? body.message : fallback
  return toErrorWithCode(result, message)
}

export const authProvider: AuthProvider = {
  async login(params: { email?: string; password?: string; idToken?: string }) {
    if (params.idToken) {
      const googleResult = await googleLoginRequest(params.idToken)
      if (googleResult.status >= 400 || !isAuthResponse(googleResult.body)) {
        return toGoogleError(googleResult)
      }
      // Google sessions persist through the same success path as password
      // sessions, so the shell, reload, and logout behave identically.
      return toAuthResult(googleResult, i18n.t("google.failed"))
    }
    const result = await login(params.email ?? "", params.password ?? "")
    return toAuthResult(result, "Invalid email or password.")
  },

  async register(params: { name?: string; email?: string; password?: string }) {
    const result = await register(
      params.name ?? "",
      params.email ?? "",
      params.password ?? ""
    )
    if (result.status === 409) {
      return {
        success: false,
        error: new Error("An account with this email already exists."),
      }
    }
    return toAuthResult(result, "Please fill in name, email and password.")
  },

  async forgotPassword(params: Partial<ForgotPasswordRequest>) {
    const result = await forgotPasswordRequest(params.email ?? "")
    // A 202 means the request was accepted for any well-formed address. It
    // never reveals whether an account exists and never starts a session.
    if (result.status === 202) return { success: true }
    return toActionError(result, "Could not send the reset link.")
  },

  async updatePassword(params: Partial<ResetPasswordRequest>) {
    const result = await resetPasswordRequest(
      params.token ?? "",
      params.newPassword ?? ""
    )
    // A 204 means the Reset token was consumed and the credential written. The
    // local session is cleared so a signed-in visitor who reset their password
    // lands on the sign-in page instead of being bounced to the Dashboard.
    if (result.status === 204) {
      resetAuthState()
      return { success: true }
    }
    // invalid_token (and any other failure) must not touch the session: the
    // caller may still be signed in with the old credential.
    return toActionError(result, "This reset link is invalid or has expired.")
  },

  async logout() {
    resetAuthState()
    return { success: true, redirectTo: "/login" }
  },

  async check() {
    if (inMemoryUser) return { authenticated: true }
    return { authenticated: false, redirectTo: "/login" }
  },

  async onError(error: unknown) {
    // Only force a logout when the request was rejected as *unauthenticated*.
    // Domain 401s — e.g. a wrong current-password on the password form — carry a
    // different `code` and must not end the session.
    const code = (
      error as {
        response?: { data?: { code?: unknown } }
      }
    )?.response?.data?.code
    if (code === "unauthorized") return { logout: true, redirectTo: "/login" }
    return { logout: false }
  },

  async getIdentity() {
    return inMemoryUser
  },

  async getPermissions() {
    return inMemoryUser ? roleIdsOf(inMemoryUser.roles) : null
  },
}
