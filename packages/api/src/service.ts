import { z } from "zod"

import { signToken, verifyToken, type TokenClaims } from "./auth"
import {
  RESET_TOKEN_TTL_MS,
  ensureSeedUsers,
  resetTokens,
  roles,
  userRoleIds,
  users,
  type ResetTokenEntity,
  type RoleStatus,
  type UserEntity,
} from "./collections"
import { MEMBER_ROLE_ID } from "./policy"

/**
 * The mock backend's business logic, shared by the MSW handlers (browser +
 * Node smoke tests) and the client auth provider (which authenticates against
 * the same in-memory store, in the browser). This module is deliberately
 * framework-free: no MSW, no `Request`/`Response`, no top-level `await`, so it
 * can be bundled into the browser without dragging in the handler machinery.
 */

/** The Role identity and display summary embedded in a User response. */
export interface RoleSummary {
  id: string
  title: string
  status: RoleStatus
}

export interface PublicUser {
  id: string
  name: string
  email: string
  /** Every Role the User holds; the only Role field in the response. */
  roles: RoleSummary[]
  /** Whether the User has a password; false for a Google-only User. */
  hasPassword: boolean
  createdAt: string
  updatedAt: string
  createdBy: string | null
  updatedBy: string | null
}

export interface AuthResponseBody {
  accessToken: string
  refreshToken: string
  user: PublicUser
}

export interface ServiceResult {
  status: number
  body: unknown
}

/**
 * Resolves one stored Role id to the identity and display summary the contract
 * embeds. The seed and write paths guarantee the Role exists; the fallback
 * keeps an unknown reference from turning a read into a 500.
 */
function toRoleSummary(roleId: string): RoleSummary {
  const role = roles.findFirst((query) => query.where({ id: roleId }))
  return role
    ? { id: role.id, title: role.title, status: role.status }
    : { id: roleId, title: roleId, status: "active" }
}

export function toPublicUser(user: UserEntity): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    roles: userRoleIds(user)
      .map(toRoleSummary)
      // Title order is the contract; the id tiebreak keeps the order stable
      // if a legacy or hand-edited store holds two Roles with one title.
      .sort(
        (a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
      ),
    // Server-derived: a Google-only User has no stored password. This is the
    // client's signal for whether password change can succeed.
    hasPassword: user.password != null,
    createdAt: user.createdAt,
    // The contract requires these fields on every User response; legacy and
    // seeded records predate them, so fall back rather than weaken the shape.
    updatedAt: user.updatedAt ?? user.createdAt,
    createdBy: user.createdBy ?? null,
    updatedBy: user.updatedBy ?? null,
  }
}

/** The current password version, defaulting legacy/seeded records to zero. */
function passwordVersionOf(user: UserEntity): number {
  return user.passwordVersion ?? 0
}

/**
 * True when a token's password version matches the User's current version.
 * `verifyToken` normalizes an absent claim to zero, so a legacy token remains
 * current for a User whose version is still zero.
 */
function isCurrentPasswordVersion(
  claims: TokenClaims,
  user: UserEntity
): boolean {
  return claims.passwordVersion === passwordVersionOf(user)
}

function authResponse(user: UserEntity): AuthResponseBody {
  const passwordVersion = passwordVersionOf(user)
  // The Role id array is the sole Role claim on both tokens; legacy stored
  // records normalize through `userRoleIds`, so no scalar is ever signed.
  const roleIds = userRoleIds(user)
  return {
    accessToken: signToken({
      sub: user.id,
      roleIds,
      type: "access",
      passwordVersion,
    }),
    refreshToken: signToken({
      sub: user.id,
      roleIds,
      type: "refresh",
      passwordVersion,
    }),
    user: toPublicUser(user),
  }
}

function error(code: string, message: string, status: number): ServiceResult {
  return { status, body: { code, message } }
}

/** Resolves the caller for a bearer access token, or null when invalid. */
export function getUserByAccessToken(
  token: string | null | undefined
): UserEntity | null {
  if (!token) return null
  const claims = verifyToken(token)
  if (!claims || claims.type !== "access") return null
  const user =
    users.findFirst((query) => query.where({ id: claims.sub })) ?? null
  if (!user) return null
  // A reset bumps the User's password version, so a token issued before it is
  // stale even though its signature still verifies.
  if (!isCurrentPasswordVersion(claims, user)) return null
  return user
}

export async function registerUser(
  name: unknown,
  email: unknown,
  password: unknown
): Promise<ServiceResult> {
  if (
    typeof name !== "string" ||
    typeof email !== "string" ||
    typeof password !== "string"
  ) {
    return error(
      "invalid_request",
      "name, email and password are required.",
      400
    )
  }
  const normalizedEmail = email.toLowerCase()
  if (users.findFirst((query) => query.where({ email: normalizedEmail }))) {
    return error(
      "email_taken",
      "An account with this email already exists.",
      409
    )
  }
  const user = await users.create({
    id: `usr_${crypto.randomUUID()}`,
    name,
    email: normalizedEmail,
    roleIds: [MEMBER_ROLE_ID],
    password,
    createdAt: new Date().toISOString(),
  })
  return { status: 201, body: authResponse(user) }
}

export async function loginUser(
  email: unknown,
  password: unknown
): Promise<ServiceResult> {
  if (typeof email !== "string" || typeof password !== "string") {
    return error("invalid_request", "email and password are required.", 400)
  }
  // The mock's demo accounts must exist server-side for login even when the
  // store already holds a freshly registered user.
  await ensureSeedUsers()
  const normalizedEmail = email.toLowerCase()
  const user = users.findFirst((query) =>
    query.where({ email: normalizedEmail })
  )
  // A Google-only User has no stored password, so no supplied value — not even
  // an empty string — can match. Checking null explicitly keeps that intent.
  if (!user || user.password == null || user.password !== password) {
    return error("invalid_credentials", "Incorrect email or password.", 401)
  }
  return { status: 200, body: authResponse(user) }
}

const emailSchema = z.email()

const MOCK_GOOGLE_PREFIX = "mock.google."

/** Decodes a base64url string the way `auth.ts` encodes its mock tokens. */
function decodeBase64Url(input: string): string | null {
  try {
    const normalized = input.replace(/-/g, "+").replace(/_/g, "/")
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")
    const binary = atob(padded)
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

/**
 * Reads the claim payload from a Google ID token, or null when it cannot be
 * decoded. The mock accepts either the demo's `mock.google.<base64url JSON>`
 * credential or a real three-segment GIS JWT (whose middle segment carries the
 * claims). The prefix is checked first because splitting `mock.google.<json>`
 * on dots would otherwise mistake the literal `google` for the payload.
 */
function decodeGoogleClaims(idToken: string): Record<string, unknown> | null {
  let encoded: string
  if (idToken.startsWith(MOCK_GOOGLE_PREFIX)) {
    encoded = idToken.slice(MOCK_GOOGLE_PREFIX.length)
  } else {
    const parts = idToken.split(".")
    if (parts.length !== 3) return null
    encoded = parts[1] ?? ""
  }
  if (encoded === "") return null

  const decoded = decodeBase64Url(encoded)
  if (decoded === null) return null
  try {
    const value: unknown = JSON.parse(decoded)
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return null
    }
    return value as Record<string, unknown>
  } catch {
    return null
  }
}

/**
 * Exchanges a Google ID token for a session (ADR-0025). This mock decodes the
 * claims but deliberately does not verify the signature, `aud`, or `iss`: it
 * runs in the browser and is not a security boundary. The contract is the
 * authority for the FastAPI verification requirements.
 *
 * A returning identity is matched by its Google subject, so an edited name and
 * an Administrator-assigned Role survive later sign-ins. When no subject
 * matches but the verified email belongs to a live password User, the request
 * is refused with `email_taken` — password accounts are never auto-linked.
 * Otherwise the first sign-in provisions a passwordless Member.
 */
export async function googleLogin(idToken: unknown): Promise<ServiceResult> {
  if (typeof idToken !== "string" || idToken === "") {
    return error("invalid_request", "idToken is required.", 400)
  }

  const invalid = () =>
    error(
      "invalid_google_token",
      "The Google ID token is invalid or has expired.",
      401
    )

  const claims = decodeGoogleClaims(idToken)
  if (!claims) return invalid()

  const { sub, email, name, email_verified: emailVerified, exp } = claims
  if (
    typeof sub !== "string" ||
    sub.trim() === "" ||
    typeof email !== "string" ||
    email.trim() === "" ||
    typeof name !== "string" ||
    name.trim() === "" ||
    emailVerified !== true
  ) {
    return invalid()
  }

  const normalizedEmail = email.trim().toLowerCase()
  if (!emailSchema.safeParse(normalizedEmail).success) return invalid()

  // `exp` is an optional ID-token claim measured in seconds since the epoch.
  // An absent claim is accepted for the demo credential; a present but
  // malformed or past value is rejected along with every other decode failure.
  if (exp !== undefined) {
    if (typeof exp !== "number" || !Number.isFinite(exp)) return invalid()
    if (exp <= Date.now() / 1000) return invalid()
  }

  const returning = users.findFirst((query) => query.where({ googleSub: sub }))
  if (returning) return { status: 200, body: authResponse(returning) }

  const emailOwner = users.findFirst((query) =>
    query.where({ email: normalizedEmail })
  )
  if (emailOwner) {
    return error(
      "email_taken",
      "An account with this email already exists. Sign in with your password instead.",
      409
    )
  }

  const user = await users.create({
    id: `usr_${crypto.randomUUID()}`,
    name,
    email: normalizedEmail,
    roleIds: [MEMBER_ROLE_ID],
    password: null,
    googleSub: sub,
    createdAt: new Date().toISOString(),
  })
  return { status: 200, body: authResponse(user) }
}

/**
 * Records a pending Reset token for any well-formed address (ADR-0024).
 * Known, unknown, and Deleted addresses all receive the same empty 202, so the
 * operation cannot be used to enumerate accounts. The token is stored for the
 * next step of the flow; it never appears in the response. A new request
 * supersedes any earlier pending token for the same identity.
 */
export async function requestPasswordReset(
  email: unknown
): Promise<ServiceResult> {
  const normalizedEmail =
    typeof email === "string" ? email.trim().toLowerCase() : ""
  if (!emailSchema.safeParse(normalizedEmail).success) {
    return error("validation_error", "A valid email address is required.", 400)
  }

  const user = users.findFirst((query) =>
    query.where({ email: normalizedEmail })
  )
  for (const existing of resetTokens.all()) {
    const sameIdentity = user
      ? existing.userId === user.id
      : existing.userId === null && existing.email === normalizedEmail
    if (sameIdentity) resetTokens.delete(existing)
  }

  const now = new Date()
  await resetTokens.create({
    token: crypto.randomUUID(),
    email: normalizedEmail,
    userId: user?.id ?? null,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + RESET_TOKEN_TTL_MS).toISOString(),
  })
  return { status: 202, body: null }
}

/**
 * The newest pending (not-yet-used) Reset token recorded for an address, or
 * null when none exists. The address is normalized the same way as a request,
 * and the lookup deliberately ignores `userId` so an unknown address's pending
 * record resolves just like a live User's. This is the single token-lookup
 * helper shared by the mock-only link and the smoke seam: the endpoint never
 * returns the token because a real deployment delivers it by email.
 */
export function latestPendingResetToken(email: string): string | null {
  const normalizedEmail = email.trim().toLowerCase()
  let newest: ResetTokenEntity | null = null
  for (const record of resetTokens.all()) {
    if (record.usedAt) continue
    if (record.email !== normalizedEmail) continue
    if (!newest || record.createdAt > newest.createdAt) newest = record
  }
  return newest?.token ?? null
}

/**
 * Completes a Password reset from a delivered Reset token (ADR-0024). A valid
 * token sets the new password, records the User as its own last updater, and is
 * consumed so it cannot be replayed. Invalid, expired, used, superseded, and
 * no-User tokens all fail identically with `invalid_token` so the endpoint
 * reveals nothing about account state. The write also bumps the password
 * version, revoking every session issued before the reset.
 */
export async function resetPassword(
  token: unknown,
  newPassword: unknown
): Promise<ServiceResult> {
  const invalidToken = () =>
    error("invalid_token", "This reset link is invalid or has expired.", 400)

  if (typeof token !== "string" || token === "") return invalidToken()
  if (typeof newPassword !== "string" || newPassword === "") {
    return error("validation_error", "A new password is required.", 400)
  }

  const record = resetTokens.findFirst((query) => query.where({ token }))
  if (!record || record.usedAt) return invalidToken()

  const now = new Date()
  if (now.getTime() >= new Date(record.expiresAt).getTime()) {
    return invalidToken()
  }
  // A token requested for an unknown or removed address carries no User and
  // must never authorise a credential write.
  const { userId } = record
  if (!userId) return invalidToken()

  const user = users.findFirst((query) => query.where({ id: userId }))
  if (!user) return invalidToken()

  await users.update(user, {
    data(draft) {
      // A Google-only User has a null password; this reset is the documented
      // path to set a first one. It works the same for an existing password.
      draft.password = newPassword
      // Bumping the version revokes every access and refresh token issued
      // before this reset (ADR-0024).
      draft.passwordVersion = passwordVersionOf(user) + 1
      draft.updatedAt = now.toISOString()
      draft.updatedBy = user.id
    },
    strict: true,
  })
  await resetTokens.update(record, {
    data(draft) {
      draft.usedAt = now.toISOString()
    },
    strict: true,
  })
  return { status: 204, body: null }
}

export function refreshAccessToken(refreshToken: unknown): ServiceResult {
  if (typeof refreshToken !== "string") {
    return error("invalid_request", "refreshToken is required.", 400)
  }
  const claims = verifyToken(refreshToken)
  if (!claims || claims.type !== "refresh") {
    return error("unauthorized", "Invalid refresh token.", 401)
  }
  const user = users.findFirst((query) => query.where({ id: claims.sub }))
  if (!user) return error("unauthorized", "Invalid refresh token.", 401)
  // Exchange fails once a reset has bumped the User's password version.
  if (!isCurrentPasswordVersion(claims, user)) {
    return error("unauthorized", "Invalid refresh token.", 401)
  }
  return { status: 200, body: authResponse(user) }
}
