import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { setupServer } from "msw/node"
import {
  ensureSeedPages,
  ensureSeedUsers,
  handlers,
  latestPendingResetToken,
  pages,
  resetDb,
  resolveHomePageId,
  roles,
  tasks,
  users,
  type TokenClaims,
} from "../src/index"
import { signToken, verifyToken } from "../src/auth"
import {
  subscribeToTaskLiveEvents,
  type TaskLiveEvent,
} from "../src/live-events"
import { resetOrphanManifestWarnings } from "../src/page-endpoint-access"

// The read path interprets legacy date-only records as local midnight. Pin the
// test process to UTC so the expected instants are deterministic.
const originalTimeZone = process.env.TZ
process.env.TZ = "UTC"

const server = setupServer(...handlers)

const BASE_URL = "http://localhost"

interface ApiOptions {
  method?: string
  token?: string
  body?: unknown
}

async function api(path: string, options: ApiOptions = {}): Promise<Response> {
  const { method = "GET", token, body } = options
  const headers = new Headers()
  if (token) headers.set("authorization", `Bearer ${token}`)
  if (body !== undefined) headers.set("content-type", "application/json")

  return fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

async function login(
  email: string,
  password: string
): Promise<{ accessToken: string; refreshToken: string }> {
  const response = await api("/api/auth/login", {
    method: "POST",
    body: { email, password },
  })
  expect(response.status).toBe(200)
  return (await response.json()) as {
    accessToken: string
    refreshToken: string
  }
}

/**
 * A User provisioned by Google sign-in: they hold a Google subject and have no
 * password until they complete a Password reset.
 */
async function createGoogleOnlyUser(): Promise<void> {
  await users.create({
    id: "usr_google_only",
    name: "Grace Google",
    email: "google@example.com",
    roleIds: ["rol_member"],
    password: null,
    googleSub: "google-sub-123",
    createdAt: "2026-01-01T00:00:00.000Z",
  })
}

/**
 * Builds the `mock.google.<base64url JSON>` ID token the demo button posts.
 * Claims follow the ID-token shape, including `exp` in seconds since the epoch.
 */
function googleIdToken(claims: Record<string, unknown>): string {
  const encoded = btoa(JSON.stringify(claims))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
  return `mock.google.${encoded}`
}

/** A complete, currently valid claim set for one fixed Google identity. */
function validGoogleClaims(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    sub: "google-demo-grace",
    email: "google@example.com",
    name: "Grace Google",
    email_verified: true,
    exp: Math.floor(Date.now() / 1000) + 60 * 60,
    ...overrides,
  }
}

interface GoogleAuthBody {
  accessToken?: string
  refreshToken?: string
  code?: string
  message?: string
  user?: {
    id: string
    name: string
    email: string
    hasPassword: boolean
    roles: Array<{ id: string; title: string; status: string }>
  }
}

async function signInWithGoogle(
  idToken: unknown
): Promise<{ response: Response; body: GoogleAuthBody }> {
  const response = await api("/api/auth/google", {
    method: "POST",
    body: idToken === undefined ? {} : { idToken },
  })
  return { response, body: (await response.json()) as GoogleAuthBody }
}

beforeAll(() => server.listen({ onUnhandledFrame: "error" }))
afterEach(() => {
  server.resetHandlers()
  vi.useRealTimers()
  process.env.TZ = "UTC"
})
afterAll(() => {
  server.close()
  process.env.TZ = originalTimeZone
})
beforeEach(async () => {
  await resetDb()
})

describe("auth", () => {
  it("registers an account and logs in", async () => {
    const register = await api("/api/auth/register", {
      method: "POST",
      body: { name: "New User", email: "new@example.com", password: "secret" },
    })
    expect(register.status).toBe(201)
    const registered = (await register.json()) as {
      accessToken: string
      refreshToken: string
      user: {
        id: string
        email: string
        hasPassword: boolean
        roles: Array<{ id: string; title: string; status: string }>
      }
    }
    expect(registered.accessToken).toBeTruthy()
    expect(registered.refreshToken).toBeTruthy()
    expect(registered.user).not.toHaveProperty("roleId")
    expect(registered.user).not.toHaveProperty("role")
    expect(registered.user.roles).toEqual([
      { id: "rol_member", title: "Member", status: "active" },
    ])
    expect(registered.user.email).toBe("new@example.com")
    expect(registered.user.hasPassword).toBe(true)

    const loginRes = await api("/api/auth/login", {
      method: "POST",
      body: { email: "new@example.com", password: "secret" },
    })
    expect(loginRes.status).toBe(200)
    const loggedIn = (await loginRes.json()) as {
      user: {
        hasPassword: boolean
        roles: Array<{ id: string; title: string }>
      }
    }
    expect(loggedIn.user.hasPassword).toBe(true)
    expect(loggedIn.user.roles).toEqual([
      { id: "rol_member", title: "Member", status: "active" },
    ])
  })

  it("issues access tokens carrying only the Role id array", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const claims = verifyToken(accessToken)
    expect(claims).toMatchObject({
      sub: "usr_member",
      roleIds: ["rol_member"],
      type: "access",
    })
    expect(claims).not.toHaveProperty("roleId")
  })

  it("issues a seeded multi-Role User's access token with the Role id array", async () => {
    const { accessToken } = await login("bob@example.com", "bobpass")

    expect(verifyToken(accessToken)).toMatchObject({
      sub: "usr_bob",
      roleIds: ["rol_member", "rol_manager"],
      type: "access",
    })
  })

  it("rejects a duplicate email with 409", async () => {
    const res = await api("/api/auth/register", {
      method: "POST",
      body: { name: "Dup", email: "admin@example.com", password: "secret" },
    })
    expect(res.status).toBe(409)
  })

  it("rejects a wrong password with 401", async () => {
    const res = await api("/api/auth/login", {
      method: "POST",
      body: { email: "member@example.com", password: "wrong" },
    })
    expect(res.status).toBe(401)
  })

  it("refuses password sign-in for a User with no password", async () => {
    await createGoogleOnlyUser()

    // A null-password User can never satisfy password sign-in, not even with
    // an empty string or the literal "null".
    for (const password of ["", "null", "anything"]) {
      const res = await api("/api/auth/login", {
        method: "POST",
        body: { email: "google@example.com", password },
      })
      expect(res.status).toBe(401)
      await expect(res.json()).resolves.toMatchObject({
        code: "invalid_credentials",
      })
    }
  })

  it("refreshes an access token", async () => {
    const { refreshToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/auth/refresh", {
      method: "POST",
      body: { refreshToken },
    })
    expect(res.status).toBe(200)
    const data = (await res.json()) as {
      accessToken: string
      refreshToken: string
      user: { roles: Array<{ id: string; title: string; status: string }> }
    }
    expect(data.accessToken).toBeTruthy()
    expect(data.refreshToken).toBeTruthy()
    expect(data.user.roles).toEqual([
      { id: "rol_member", title: "Member", status: "active" },
    ])
  })

  it("logs out", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/auth/logout", {
      method: "POST",
      token: accessToken,
    })
    expect(res.status).toBe(204)
  })
})

describe("google auth", () => {
  async function listUsersCount(): Promise<number> {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users", { token: accessToken })
    expect(res.status).toBe(200)
    return ((await res.json()) as Array<unknown>).length
  }

  it("provisions a Member from a valid mock ID token and authorizes the API", async () => {
    const { response, body } = await signInWithGoogle(
      googleIdToken(validGoogleClaims())
    )

    expect(response.status).toBe(200)
    expect(body.accessToken).toBeTruthy()
    expect(body.refreshToken).toBeTruthy()
    expect(body.user).toMatchObject({
      name: "Grace Google",
      email: "google@example.com",
      hasPassword: false,
      roles: [{ id: "rol_member", title: "Member", status: "active" }],
    })
    // The Google subject is stored, never published.
    expect(body.user).not.toHaveProperty("googleSub")
    expect(body).not.toHaveProperty("googleSub")

    const me = await api("/api/users/me", { token: body.accessToken })
    expect(me.status).toBe(200)
    const profile = (await me.json()) as Record<string, unknown>
    expect(profile).toMatchObject({
      id: body.user?.id,
      email: "google@example.com",
      name: "Grace Google",
      hasPassword: false,
      roles: [{ id: "rol_member", title: "Member", status: "active" }],
    })
    expect(profile).not.toHaveProperty("roleId")
    expect(profile).not.toHaveProperty("role")
    expect(profile).not.toHaveProperty("googleSub")
  })

  it("matches a returning identity by Google subject without creating a duplicate", async () => {
    const first = await signInWithGoogle(googleIdToken(validGoogleClaims()))
    const second = await signInWithGoogle(googleIdToken(validGoogleClaims()))

    expect(first.response.status).toBe(200)
    expect(second.response.status).toBe(200)
    expect(second.body.user?.id).toBe(first.body.user?.id)
    expect(await listUsersCount()).toBe(4)
  })

  it("accepts a real three-segment GIS-style JWT by decoding its payload", async () => {
    const payload = googleIdToken(validGoogleClaims()).slice(
      "mock.google.".length
    )
    const { response, body } = await signInWithGoogle(
      `header.${payload}.signature`
    )

    expect(response.status).toBe(200)
    expect(body.user?.email).toBe("google@example.com")
  })

  it("refuses a password-owned email with 409 and never auto-links", async () => {
    const registered = await api("/api/auth/register", {
      method: "POST",
      body: {
        name: "Password Owner",
        email: "owner@example.com",
        password: "secret",
      },
    })
    expect(registered.status).toBe(201)
    expect(await listUsersCount()).toBe(4)

    const { response, body } = await signInWithGoogle(
      googleIdToken(
        validGoogleClaims({
          sub: "different-google-sub",
          email: "owner@example.com",
        })
      )
    )

    expect(response.status).toBe(409)
    expect(body).toMatchObject({ code: "email_taken" })
    expect(body.message).toMatch(/password/i)
    expect(body.accessToken).toBeUndefined()
    expect(body.refreshToken).toBeUndefined()

    // No User was created or linked: the password still signs in, and a repeat
    // Google attempt for the same subject still collides.
    const passwordLogin = await api("/api/auth/login", {
      method: "POST",
      body: { email: "owner@example.com", password: "secret" },
    })
    expect(passwordLogin.status).toBe(200)
    expect(await listUsersCount()).toBe(4)
    const again = await signInWithGoogle(
      googleIdToken(
        validGoogleClaims({
          sub: "different-google-sub",
          email: "owner@example.com",
        })
      )
    )
    expect(again.response.status).toBe(409)
  })

  it("rejects a missing or non-string idToken with 400 invalid_request", async () => {
    for (const idToken of [undefined, null, 42, {}]) {
      const { response, body } = await signInWithGoogle(idToken)
      expect(response.status).toBe(400)
      expect(body).toMatchObject({ code: "invalid_request" })
      expect(body.accessToken).toBeUndefined()
    }
    expect(await listUsersCount()).toBe(3)
  })

  it("rejects undecodable and claimless tokens with 401 invalid_google_token", async () => {
    const invalidTokens: unknown[] = [
      "not-a-token",
      "mock.google.not-base64-json",
      "header.not-base64.signature",
      googleIdToken(validGoogleClaims({ sub: "" })),
      googleIdToken(validGoogleClaims({ email: "" })),
      googleIdToken(validGoogleClaims({ name: "" })),
      googleIdToken(
        validGoogleClaims({
          sub: undefined,
          email: undefined,
          name: undefined,
        })
      ),
    ]

    for (const idToken of invalidTokens) {
      const { response, body } = await signInWithGoogle(idToken)
      expect(response.status).toBe(401)
      expect(body).toMatchObject({ code: "invalid_google_token" })
      expect(body.accessToken).toBeUndefined()
      expect(body.user).toBeUndefined()
    }
    expect(await listUsersCount()).toBe(3)
  })

  it("rejects an expired token with 401 invalid_google_token", async () => {
    const { response, body } = await signInWithGoogle(
      googleIdToken(
        validGoogleClaims({
          exp: Math.floor(Date.now() / 1000) - 60,
        })
      )
    )

    expect(response.status).toBe(401)
    expect(body).toMatchObject({ code: "invalid_google_token" })
    expect(await listUsersCount()).toBe(3)
  })

  it("rejects an unverified email with 401 invalid_google_token", async () => {
    for (const emailVerified of [false, "true", 1, undefined]) {
      const { response, body } = await signInWithGoogle(
        googleIdToken(validGoogleClaims({ email_verified: emailVerified }))
      )
      expect(response.status).toBe(401)
      expect(body).toMatchObject({ code: "invalid_google_token" })
    }
    expect(await listUsersCount()).toBe(3)
  })

  it("preserves an edited name across a later Google sign-in", async () => {
    const first = await signInWithGoogle(googleIdToken(validGoogleClaims()))
    const id = first.body.user?.id
    expect(typeof id).toBe("string")

    const edited = await api("/api/users/me", {
      method: "PATCH",
      token: first.body.accessToken,
      body: { name: "Grace Renamed" },
    })
    expect(edited.status).toBe(200)

    const again = await signInWithGoogle(googleIdToken(validGoogleClaims()))
    expect(again.body.user?.id).toBe(id)
    expect(again.body.user?.name).toBe("Grace Renamed")
  })

  it("keeps an Administrator role change across the next Google sign-in", async () => {
    const first = await signInWithGoogle(googleIdToken(validGoogleClaims()))
    const id = first.body.user?.id
    const { accessToken: adminToken } = await login(
      "admin@example.com",
      "adminpass"
    )

    const changed = await api(`/api/users/${id}/roles`, {
      method: "PUT",
      token: adminToken,
      body: { roleIds: ["rol_admin"] },
    })
    expect(changed.status).toBe(200)

    const again = await signInWithGoogle(googleIdToken(validGoogleClaims()))
    expect(again.body.user?.id).toBe(id)
    expect(again.body.user?.roles).toEqual([
      { id: "rol_admin", title: "Administrator", status: "active" },
    ])
  })

  it("provisions a fresh User after a Google-created User is deleted", async () => {
    const first = await signInWithGoogle(googleIdToken(validGoogleClaims()))
    const id = first.body.user?.id
    expect(typeof id).toBe("string")

    const { accessToken: adminToken } = await login(
      "admin@example.com",
      "adminpass"
    )
    const deleted = await api(`/api/users/${id}`, {
      method: "DELETE",
      token: adminToken,
    })
    expect(deleted.status).toBe(204)

    // The old session no longer resolves the User.
    expect(
      (await api("/api/users/me", { token: first.body.accessToken })).status
    ).toBe(401)

    const again = await signInWithGoogle(googleIdToken(validGoogleClaims()))
    expect(again.response.status).toBe(200)
    expect(again.body.user?.id).not.toBe(id)
    expect(again.body.user?.id).toMatch(/^usr_/)
    expect(await listUsersCount()).toBe(4)
  })

  it("adopts a password through reset, revoking Google sessions, and keeps Google sign-in", async () => {
    // Provision the Google-only User and keep the session it was issued.
    const first = await signInWithGoogle(googleIdToken(validGoogleClaims()))
    expect(first.response.status).toBe(200)
    const id = first.body.user?.id
    const accessToken = first.body.accessToken as string
    const refreshToken = first.body.refreshToken as string
    expect(typeof id).toBe("string")
    expect((await api("/api/users/me", { token: accessToken })).status).toBe(
      200
    )

    // Request a reset and take the delivered token, as the email inbox would.
    const requested = await api("/api/auth/forgot-password", {
      method: "POST",
      body: { email: "google@example.com" },
    })
    expect(requested.status).toBe(202)
    const token = latestPendingResetToken("google@example.com")
    expect(token).toBeTruthy()
    const completed = await api("/api/auth/reset-password", {
      method: "POST",
      body: { token, newPassword: "first-pass" },
    })
    expect(completed.status).toBe(204)

    // The reset bumped the password version, so the tokens issued by Google
    // before it no longer resolve.
    expect((await api("/api/users/me", { token: accessToken })).status).toBe(
      401
    )
    const refreshed = await api("/api/auth/refresh", {
      method: "POST",
      body: { refreshToken },
    })
    expect(refreshed.status).toBe(401)

    // The new password signs in to the same User and reports hasPassword.
    const passwordLogin = await api("/api/auth/login", {
      method: "POST",
      body: { email: "google@example.com", password: "first-pass" },
    })
    expect(passwordLogin.status).toBe(200)
    const passwordBody = (await passwordLogin.json()) as {
      user: { id: string; hasPassword: boolean }
    }
    expect(passwordBody.user.id).toBe(id)
    expect(passwordBody.user.hasPassword).toBe(true)

    // Google still matches the same User by subject after the reset.
    const again = await signInWithGoogle(googleIdToken(validGoogleClaims()))
    expect(again.response.status).toBe(200)
    expect(again.body.user?.id).toBe(id)
    expect(again.body.user?.hasPassword).toBe(true)
  })
})

describe("password reset", () => {
  const THIRTY_MINUTES_MS = 30 * 60 * 1000

  async function requestReset(email: string): Promise<Response> {
    return api("/api/auth/forgot-password", {
      method: "POST",
      body: { email },
    })
  }

  async function reset(token: string, newPassword: string): Promise<Response> {
    return api("/api/auth/reset-password", {
      method: "POST",
      body: { token, newPassword },
    })
  }

  /**
   * The endpoint never returns the token: a real deployment delivers it by
   * email. In the mock that delivery channel is the persisted collection, so
   * the test reads it here to play the inbox. Every assertion below is made
   * through HTTP, never against storage shape.
   */
  function deliveredToken(email: string): string {
    const token = latestPendingResetToken(email)
    if (!token) throw new Error(`No reset token was delivered for ${email}`)
    return token
  }

  /** Fakes `Date` only, so the mock's expiry comparison sees the test clock. */
  function freezeClock(at: Date): void {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(at)
  }

  it("accepts a known, unknown, and removed address with the same bare 202", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const removed = await api("/api/users/usr_member", {
      method: "DELETE",
      token: accessToken,
    })
    expect(removed.status).toBe(204)

    for (const email of [
      "admin@example.com",
      "nobody@example.com",
      "member@example.com",
    ]) {
      const res = await requestReset(email)
      expect(res.status).toBe(202)
      expect(await res.text()).toBe("")
    }
  })

  it("rejects a malformed address with 400 validation_error", async () => {
    const res = await requestReset("not-an-email")
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      code: "validation_error",
    })
  })

  it("sets the new password with a valid token; the new password signs in and the old one is rejected", async () => {
    await requestReset("member@example.com")
    const res = await reset(
      deliveredToken("member@example.com"),
      "brand-new-pass"
    )
    expect(res.status).toBe(204)
    expect(await res.text()).toBe("")

    const newLogin = await api("/api/auth/login", {
      method: "POST",
      body: { email: "member@example.com", password: "brand-new-pass" },
    })
    expect(newLogin.status).toBe(200)

    const oldLogin = await api("/api/auth/login", {
      method: "POST",
      body: { email: "member@example.com", password: "memberpass" },
    })
    expect(oldLogin.status).toBe(401)
  })

  it("sets a first password for a Google-only User", async () => {
    await createGoogleOnlyUser()

    await requestReset("google@example.com")
    const res = await reset(deliveredToken("google@example.com"), "first-pass")
    expect(res.status).toBe(204)

    const newLogin = await api("/api/auth/login", {
      method: "POST",
      body: { email: "google@example.com", password: "first-pass" },
    })
    expect(newLogin.status).toBe(200)
    const body = (await newLogin.json()) as { user: { hasPassword: boolean } }
    expect(body.user.hasPassword).toBe(true)
  })

  it("records the User as its own last updater", async () => {
    await requestReset("member@example.com")
    await reset(deliveredToken("member@example.com"), "brand-new-pass")

    const { accessToken } = await login("member@example.com", "brand-new-pass")
    const me = await api("/api/users/me", { token: accessToken })
    expect(me.status).toBe(200)
    const body = (await me.json()) as {
      updatedBy: string | null
      updatedAt: string
    }
    expect(body.updatedBy).toBe("usr_member")
    expect(body.updatedAt).toBeTruthy()
  })

  it("revokes access and refresh tokens issued before the reset", async () => {
    const before = await login("member@example.com", "memberpass")

    await requestReset("member@example.com")
    expect(
      (await reset(deliveredToken("member@example.com"), "brand-new-pass"))
        .status
    ).toBe(204)

    // A session minted before the reset no longer resolves a User...
    const staleAccess = await api("/api/users/me", {
      token: before.accessToken,
    })
    expect(staleAccess.status).toBe(401)

    // ...and its refresh token can no longer mint a new session.
    const staleRefresh = await api("/api/auth/refresh", {
      method: "POST",
      body: { refreshToken: before.refreshToken },
    })
    expect(staleRefresh.status).toBe(401)

    // A fresh login with the new password issues usable tokens.
    const freshLogin = await api("/api/auth/login", {
      method: "POST",
      body: { email: "member@example.com", password: "brand-new-pass" },
    })
    expect(freshLogin.status).toBe(200)
    const fresh = (await freshLogin.json()) as {
      accessToken: string
      refreshToken: string
    }
    expect(
      (await api("/api/users/me", { token: fresh.accessToken })).status
    ).toBe(200)

    // The rotated pair carries the current version too.
    const rotated = await api("/api/auth/refresh", {
      method: "POST",
      body: { refreshToken: fresh.refreshToken },
    })
    expect(rotated.status).toBe(200)
    const rotatedTokens = (await rotated.json()) as { accessToken: string }
    expect(
      (await api("/api/users/me", { token: rotatedTokens.accessToken })).status
    ).toBe(200)
  })

  it("resolves a versionless token for a User whose version is zero", async () => {
    // Seeded Users, legacy sessions, and the performance-login fixture all
    // predate the password version, so both sides default to zero.
    const legacy = signToken({
      sub: "usr_member",
      roleIds: ["rol_member"],
      type: "access",
    })
    const res = await api("/api/users/me", { token: legacy })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { id: string }).id).toBe("usr_member")
  })

  it("rejects a pre-change token that carries no Role set claim", async () => {
    // Claims signed before the Role set existed carry a scalar `roleId` and no
    // `roleIds`; they must not resolve, so the holder is asked to sign in
    // again rather than have authorization derived from a stale claim.
    const token = signToken({
      sub: "usr_member",
      roleId: "rol_member",
      type: "access",
    } as unknown as TokenClaims)
    expect(verifyToken(token)).toBeNull()
    expect((await api("/api/users/me", { token })).status).toBe(401)
  })

  it("rejects a token whose Role set claim is empty", async () => {
    // Every User holds at least one Role, so an empty set is malformed rather
    // than a valid member-equivalent identity.
    const token = signToken({
      sub: "usr_member",
      roleIds: [],
      type: "access",
    })
    expect(verifyToken(token)).toBeNull()
    expect((await api("/api/users/me", { token })).status).toBe(401)
  })

  it("rejects a token whose Role set claim is not an array", async () => {
    const token = signToken({
      sub: "usr_member",
      roleIds: "rol_member",
      type: "access",
    } as unknown as TokenClaims)
    expect(verifyToken(token)).toBeNull()
    expect((await api("/api/users/me", { token })).status).toBe(401)
  })

  it("rejects a token whose password version is malformed", async () => {
    const malformedAccess = signToken({
      sub: "usr_member",
      roleIds: ["rol_member"],
      type: "access",
      passwordVersion: "1",
    } as unknown as TokenClaims)
    expect(
      (await api("/api/users/me", { token: malformedAccess })).status
    ).toBe(401)

    const malformedRefresh = signToken({
      sub: "usr_member",
      roleIds: ["rol_member"],
      type: "refresh",
      passwordVersion: null,
    } as unknown as TokenClaims)
    const res = await api("/api/auth/refresh", {
      method: "POST",
      body: { refreshToken: malformedRefresh },
    })
    expect(res.status).toBe(401)
  })

  it("rejects a token that was already used", async () => {
    await requestReset("member@example.com")
    const token = deliveredToken("member@example.com")
    expect((await reset(token, "first-pass")).status).toBe(204)

    const again = await reset(token, "second-pass")
    expect(again.status).toBe(400)
    await expect(again.json()).resolves.toMatchObject({ code: "invalid_token" })
  })

  it("rejects an unknown token with invalid_token", async () => {
    const res = await reset("not-a-real-token", "whatever")
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ code: "invalid_token" })
  })

  it("rejects a token older than 30 minutes", async () => {
    const requestedAt = new Date("2026-01-01T00:00:00.000Z")
    freezeClock(requestedAt)
    await requestReset("member@example.com")
    const token = deliveredToken("member@example.com")

    vi.setSystemTime(new Date(requestedAt.getTime() + THIRTY_MINUTES_MS + 1))
    const res = await reset(token, "brand-new-pass")
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ code: "invalid_token" })
  })

  it("only accepts the newest requested token", async () => {
    await requestReset("member@example.com")
    const first = deliveredToken("member@example.com")
    await requestReset("member@example.com")
    const second = deliveredToken("member@example.com")
    expect(first).not.toBe(second)

    const superseded = await reset(first, "first-pass")
    expect(superseded.status).toBe(400)
    await expect(superseded.json()).resolves.toMatchObject({
      code: "invalid_token",
    })

    expect((await reset(second, "second-pass")).status).toBe(204)
  })

  it("never authorizes a token requested for an address with no live User", async () => {
    await requestReset("nobody@example.com")
    const res = await reset(deliveredToken("nobody@example.com"), "whatever")
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ code: "invalid_token" })
  })

  it("rejects a blank new password with 400 validation_error", async () => {
    await requestReset("member@example.com")
    const res = await reset(deliveredToken("member@example.com"), "")
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      code: "validation_error",
    })
  })

  it("clears pending tokens when the database resets", async () => {
    await requestReset("member@example.com")
    const token = deliveredToken("member@example.com")

    await resetDb()

    const res = await reset(token, "brand-new-pass")
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({ code: "invalid_token" })
  })
})

describe("users", () => {
  it("requires auth to list users (401)", async () => {
    const res = await api("/api/users")
    expect(res.status).toBe(401)
  })

  it("lists users with the Role set and no scalar Role or password", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users", { token: accessToken })
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{
      id: string
      email: string
      hasPassword: boolean
      roles: Array<{ id: string; title: string; status: string }>
      password?: unknown
      roleId?: unknown
      role?: unknown
    }>
    expect(list.length).toBe(3)
    const admin = list.find((user) => user.id === "usr_admin")
    expect(admin).toMatchObject({
      roles: [{ id: "rol_admin", title: "Administrator", status: "active" }],
    })
    const member = list.find((user) => user.id === "usr_member")
    expect(member).toMatchObject({
      roles: [{ id: "rol_member", title: "Member", status: "active" }],
    })
    // Bob Multi holds both Member and Manager; the set is sorted by title.
    const bob = list.find((user) => user.id === "usr_bob")
    expect(bob).toMatchObject({
      email: "bob@example.com",
      roles: [
        { id: "rol_manager", title: "Manager", status: "active" },
        { id: "rol_member", title: "Member", status: "active" },
      ],
    })
    for (const user of list) {
      expect(user).not.toHaveProperty("password")
      expect(user).not.toHaveProperty("roleId")
      expect(user).not.toHaveProperty("role")
      expect(user.hasPassword).toBe(true)
      expect(user.roles.length).toBeGreaterThan(0)
      expect(user.roles).toEqual(
        [...user.roles].sort((a, b) => a.title.localeCompare(b.title))
      )
    }
  })

  it("projects a stored Role set as summaries sorted by title", async () => {
    await users.create({
      id: "usr_multi",
      name: "Multi Role",
      email: "multi@example.com",
      roleIds: ["rol_member", "rol_admin"],
      password: "multipass",
      createdAt: "2026-01-01T00:00:00.000Z",
    })

    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users", { token: accessToken })
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{
      id: string
      roles: Array<{ id: string; title: string; status: string }>
      roleId?: unknown
      role?: unknown
    }>
    const multi = list.find((user) => user.id === "usr_multi")
    expect(multi).not.toHaveProperty("roleId")
    expect(multi).not.toHaveProperty("role")
    // The set is sorted by title, not storage order.
    expect(multi?.roles.map((role) => role.title)).toEqual([
      "Administrator",
      "Member",
    ])
  })

  it("breaks Role summary title ties deterministically by id", async () => {
    // Role titles are unique through the API, but a legacy or hand-edited
    // store could collide. Sorting still has to be deterministic.
    await roles.create({
      id: "rol_tie_b",
      title: "Twin",
      description: null,
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    await roles.create({
      id: "rol_tie_a",
      title: "Twin",
      description: null,
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    await users.create({
      id: "usr_tie",
      name: "Tie Holder",
      email: "tie@example.com",
      roleIds: ["rol_tie_b", "rol_tie_a"],
      password: "tiepass",
      createdAt: "2026-01-01T00:00:00.000Z",
    })

    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users?q=tie", { token: accessToken })
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{
      id: string
      roles: Array<{ id: string; title: string }>
    }>
    expect(list[0]?.roles.map((role) => role.id)).toEqual([
      "rol_tie_a",
      "rol_tie_b",
    ])
  })

  it("normalizes a legacy scalar Role record to a one-element Role set on read", async () => {
    await users.create({
      id: "usr_legacy_scalar",
      name: "Legacy Scalar",
      email: "legacy@example.com",
      roleId: "rol_manager",
      password: "legacypass",
      createdAt: "2026-01-01T00:00:00.000Z",
    })

    const { accessToken } = await login("legacy@example.com", "legacypass")
    // The stored scalar normalizes to a one-element token claim.
    expect(verifyToken(accessToken)).toMatchObject({
      sub: "usr_legacy_scalar",
      roleIds: ["rol_manager"],
    })

    const me = await api("/api/users/me", { token: accessToken })
    expect(me.status).toBe(200)
    const profile = (await me.json()) as Record<string, unknown> & {
      roles: Array<{ id: string; title: string; status: string }>
    }
    // The Role set is the normalized one-element array, never a scalar field.
    expect(profile.roles).toEqual([
      { id: "rol_manager", title: "Manager", status: "active" },
    ])
    expect(profile).not.toHaveProperty("roleId")
    expect(profile).not.toHaveProperty("role")
    expect(Array.isArray(profile.roles)).toBe(true)

    const { accessToken: adminToken } = await login(
      "admin@example.com",
      "adminpass"
    )
    const listRes = await api("/api/users?roleId=rol_manager", {
      token: adminToken,
    })
    const list = (await listRes.json()) as Array<{
      id: string
      roles: Array<{ id: string }>
    }>
    expect(list.map((user) => user.id)).toContain("usr_legacy_scalar")
    const legacyRow = list.find((user) => user.id === "usr_legacy_scalar")
    expect(legacyRow?.roles).toEqual([
      { id: "rol_manager", title: "Manager", status: "active" },
    ])
  })

  it("seeds Users with Role id arrays instead of the legacy scalar", async () => {
    const admin = users.findFirst((query) => query.where({ id: "usr_admin" }))
    const member = users.findFirst((query) => query.where({ id: "usr_member" }))
    const bob = users.findFirst((query) => query.where({ id: "usr_bob" }))

    expect(admin?.roleIds).toEqual(["rol_admin"])
    expect(admin?.roleId).toBeUndefined()
    expect(member?.roleIds).toEqual(["rol_member"])
    expect(member?.roleId).toBeUndefined()
    expect(bob?.roleIds).toEqual(["rol_member", "rol_manager"])
    expect(bob?.roleId).toBeUndefined()
  })

  it("ensures the seeded Users on a non-empty store without touching others", async () => {
    // Simulate a store persisted before the seeded Users existed: one custom
    // User is present and the demo Users are absent. `ensureSeedUsers` must add
    // each missing seed independently and leave the custom User alone.
    users.clear()
    await users.create({
      id: "usr_custom",
      name: "Custom User",
      email: "custom@example.com",
      roleIds: ["rol_member"],
      password: "custompass",
      createdAt: "2026-01-01T00:00:00.000Z",
    })

    await ensureSeedUsers()

    const admin = users.findFirst((query) => query.where({ id: "usr_admin" }))
    const member = users.findFirst((query) => query.where({ id: "usr_member" }))
    const bob = users.findFirst((query) => query.where({ id: "usr_bob" }))
    const custom = users.findFirst((query) => query.where({ id: "usr_custom" }))
    expect(admin?.email).toBe("admin@example.com")
    expect(member?.email).toBe("member@example.com")
    expect(bob?.email).toBe("bob@example.com")
    expect(bob?.roleIds).toEqual(["rol_member", "rol_manager"])
    expect(custom).toMatchObject({
      email: "custom@example.com",
      roleIds: ["rol_member"],
    })
  })

  it("keeps describing an inactive Role a User already holds", async () => {
    await users.create({
      id: "usr_inactive_holder",
      name: "Inactive Holder",
      email: "inactive@example.com",
      roleIds: ["rol_writer"],
      password: "inactivepass",
      createdAt: "2026-01-01T00:00:00.000Z",
    })

    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users?roleId=rol_writer", {
      token: accessToken,
    })
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{
      id: string
      roles: Array<{ id: string; title: string; status: string }>
    }>
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      id: "usr_inactive_holder",
      roles: [{ id: "rol_writer", title: "Writer", status: "inactive" }],
    })
  })

  it("filters users by role identity, matching every holder among other Roles", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    // Member is shared: Alice holds it alone and Bob holds it with Manager.
    const members = await api("/api/users?roleId=rol_member", {
      token: accessToken,
    })
    expect(members.status).toBe(200)
    expect(members.headers.get("x-total-count")).toBe("2")
    const memberList = (await members.json()) as Array<{
      id: string
      roles: Array<{ id: string }>
    }>
    expect(memberList.map((user) => user.id)).toEqual(["usr_member", "usr_bob"])
    for (const user of memberList) {
      expect(user.roles.map((role) => role.id)).toContain("rol_member")
    }

    // Manager is held by Bob alongside Member; the filter is any-of, not the
    // legacy scalar.
    const managers = await api("/api/users?roleId=rol_manager", {
      token: accessToken,
    })
    expect(managers.status).toBe(200)
    expect(managers.headers.get("x-total-count")).toBe("1")
    const managerList = (await managers.json()) as Array<{ id: string }>
    expect(managerList.map((user) => user.id)).toEqual(["usr_bob"])

    const admins = await api("/api/users?roleId=rol_admin", {
      token: accessToken,
    })
    expect(admins.headers.get("x-total-count")).toBe("1")
    const adminList = (await admins.json()) as Array<{ id: string }>
    expect(adminList.map((user) => user.id)).toEqual(["usr_admin"])
  })

  it("ignores an unknown sort field and falls back to name", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users?_sort=roleId&_order=desc", {
      token: accessToken,
    })
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{ id: string }>
    // `roleId` is not a sortable field now that Users hold Role sets: the
    // query falls back to the default name sort, descending as requested.
    expect(list.map((user) => user.id)).toEqual([
      "usr_admin",
      "usr_bob",
      "usr_member",
    ])
  })

  it("forbids a member from deleting a user (403)", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/users/usr_admin", {
      method: "DELETE",
      token: accessToken,
    })
    expect(res.status).toBe(403)
  })

  it("lets an admin delete a user", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users/usr_member", {
      method: "DELETE",
      token: accessToken,
    })
    expect(res.status).toBe(204)

    const listRes = await api("/api/users", { token: accessToken })
    const list = (await listRes.json()) as Array<{ id: string }>
    expect(list.some((user) => user.id === "usr_member")).toBe(false)
  })

  describe("replace a user's Role set", () => {
    interface RoleSetResponse {
      id: string
      roleIds?: undefined
      roles: Array<{ id: string; title: string; status: string }>
      updatedBy: string | null
    }

    it("replaces the whole set in one write and returns the updated user", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/users/usr_member/roles", {
        method: "PUT",
        token: accessToken,
        body: { roleIds: ["rol_member", "rol_developer", "rol_manager"] },
      })
      expect(res.status).toBe(200)
      const updated = (await res.json()) as RoleSetResponse
      expect(updated.id).toBe("usr_member")
      // The response projects the Role summaries sorted by title.
      expect(updated.roles).toEqual([
        { id: "rol_developer", title: "Developer", status: "active" },
        { id: "rol_manager", title: "Manager", status: "active" },
        { id: "rol_member", title: "Member", status: "active" },
      ])
      expect(updated.updatedBy).toBe("usr_admin")

      // The whole set replaces the stored set, not merges with it.
      const stored = users.findFirst((query) =>
        query.where({ id: "usr_member" })
      )
      expect(stored?.roleIds).toEqual([
        "rol_member",
        "rol_developer",
        "rol_manager",
      ])
      expect(stored?.roleId).toBeUndefined()

      // A follow-up read sees the persisted write.
      const memberToken = (await login("member@example.com", "memberpass"))
        .accessToken
      const me = await api("/api/users/me", { token: memberToken })
      expect(me.status).toBe(200)
      const profile = (await me.json()) as {
        roles: Array<{ id: string; title: string }>
      }
      expect(profile.roles.map((role) => role.id)).toEqual([
        "rol_developer",
        "rol_manager",
        "rol_member",
      ])
    })

    it("drops a legacy scalar Role when replacing the set", async () => {
      await users.create({
        id: "usr_legacy_write",
        name: "Legacy Write",
        email: "legacy-write@example.com",
        roleId: "rol_member",
        password: "legacypass",
        createdAt: "2026-01-01T00:00:00.000Z",
      })

      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/users/usr_legacy_write/roles", {
        method: "PUT",
        token: accessToken,
        body: { roleIds: ["rol_member", "rol_developer"] },
      })
      expect(res.status).toBe(200)

      const stored = users.findFirst((query) =>
        query.where({ id: "usr_legacy_write" })
      )
      expect(stored?.roleIds).toEqual(["rol_member", "rol_developer"])
      // The record becomes set-only; the legacy scalar is dropped, not kept
      // alongside the set.
      expect(stored?.roleId).toBeUndefined()

      const token = (await login("legacy-write@example.com", "legacypass"))
        .accessToken
      const me = await api("/api/users/me", { token })
      // Role summaries are sorted by title: Developer before Member.
      expect(
        ((await me.json()) as { roles: Array<{ id: string }> }).roles.map(
          (role) => role.id
        )
      ).toEqual(["rol_developer", "rol_member"])
    })

    it("rejects an empty or malformed Role set with 400", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")

      const empty = await api("/api/users/usr_member/roles", {
        method: "PUT",
        token: accessToken,
        body: { roleIds: [] },
      })
      expect(empty.status).toBe(400)
      expect(((await empty.json()) as { code: string }).code).toBe(
        "empty_roles"
      )

      const missing = await api("/api/users/usr_member/roles", {
        method: "PUT",
        token: accessToken,
        body: {},
      })
      expect(missing.status).toBe(400)
      expect(((await missing.json()) as { code: string }).code).toBe(
        "invalid_request"
      )
    })

    it("rejects duplicate Role ids with 400", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/users/usr_member/roles", {
        method: "PUT",
        token: accessToken,
        body: { roleIds: ["rol_member", "rol_developer", "rol_member"] },
      })
      expect(res.status).toBe(400)
      expect(((await res.json()) as { code: string }).code).toBe(
        "duplicate_roles"
      )
    })

    it("rejects unknown Role ids with 400", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/users/usr_member/roles", {
        method: "PUT",
        token: accessToken,
        body: { roleIds: ["rol_member", "rol_missing"] },
      })
      expect(res.status).toBe(400)
      expect(((await res.json()) as { code: string }).code).toBe("unknown_role")
    })

    it("rejects a newly added inactive Role with 400", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      // Writer is seeded inactive and usr_member does not hold it.
      const res = await api("/api/users/usr_member/roles", {
        method: "PUT",
        token: accessToken,
        body: { roleIds: ["rol_member", "rol_writer"] },
      })
      expect(res.status).toBe(400)
      expect(((await res.json()) as { code: string }).code).toBe(
        "inactive_role"
      )

      // The rejection does not mutate the target.
      expect(
        users.findFirst((query) => query.where({ id: "usr_member" }))?.roleIds
      ).toEqual(["rol_member"])
    })

    it("accepts an already-held inactive Role in the submitted set", async () => {
      await users.create({
        id: "usr_inactive_set",
        name: "Inactive Set",
        email: "inactive-set@example.com",
        roleIds: ["rol_writer"],
        password: "inactivepass",
        createdAt: "2026-01-01T00:00:00.000Z",
      })

      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/users/usr_inactive_set/roles", {
        method: "PUT",
        token: accessToken,
        body: { roleIds: ["rol_writer", "rol_member"] },
      })
      expect(res.status).toBe(200)
      const updated = (await res.json()) as RoleSetResponse
      expect(updated.roles).toEqual([
        { id: "rol_member", title: "Member", status: "active" },
        { id: "rol_writer", title: "Writer", status: "inactive" },
      ])
      expect(
        users.findFirst((query) => query.where({ id: "usr_inactive_set" }))
          ?.roleIds
      ).toEqual(["rol_writer", "rol_member"])
    })

    it("rejects a set that would leave zero Administrators with 409", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/users/usr_admin/roles", {
        method: "PUT",
        token: accessToken,
        body: { roleIds: ["rol_member"] },
      })
      expect(res.status).toBe(409)
      expect(((await res.json()) as { code: string }).code).toBe(
        "last_administrator"
      )

      // The rejected write leaves the only Administrator untouched.
      expect(
        users.findFirst((query) => query.where({ id: "usr_admin" }))?.roleIds
      ).toEqual(["rol_admin"])
    })

    it("allows self-demotion when another Administrator remains", async () => {
      await users.create({
        id: "usr_admin_two",
        name: "Second Admin",
        email: "admin2@example.com",
        roleIds: ["rol_admin"],
        password: "adminpass2",
        createdAt: "2026-01-01T00:00:00.000Z",
      })

      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/users/usr_admin/roles", {
        method: "PUT",
        token: accessToken,
        body: { roleIds: ["rol_member"] },
      })
      expect(res.status).toBe(200)
      const updated = (await res.json()) as RoleSetResponse
      expect(updated.roles).toEqual([
        { id: "rol_member", title: "Member", status: "active" },
      ])

      expect(
        users.findFirst((query) => query.where({ id: "usr_admin" }))?.roleIds
      ).toEqual(["rol_member"])
      expect(
        users.findFirst((query) => query.where({ id: "usr_admin_two" }))
          ?.roleIds
      ).toEqual(["rol_admin"])
    })

    it("requires an Administrator and a live target", async () => {
      const unauthenticated = await api("/api/users/usr_member/roles", {
        method: "PUT",
        body: { roleIds: ["rol_member"] },
      })
      expect(unauthenticated.status).toBe(401)

      const memberToken = (await login("member@example.com", "memberpass"))
        .accessToken
      const forbidden = await api("/api/users/usr_member/roles", {
        method: "PUT",
        token: memberToken,
        body: { roleIds: ["rol_member"] },
      })
      expect(forbidden.status).toBe(403)

      const { accessToken: adminToken } = await login(
        "admin@example.com",
        "adminpass"
      )
      const missing = await api("/api/users/usr_missing/roles", {
        method: "PUT",
        token: adminToken,
        body: { roleIds: ["rol_member"] },
      })
      expect(missing.status).toBe(404)
    })
  })
})

describe("tasks", () => {
  it("requires auth to list tasks (401)", async () => {
    const res = await api("/api/tasks")
    expect(res.status).toBe(401)
  })

  it("lists seeded tasks", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/tasks", { token: accessToken })
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{
      title: string
      status: string
      createdBy: string | null
      updatedBy: string | null
    }>
    expect(list.length).toBe(150)
    expect(list.map((task) => task.title)).toContain(
      "Author the OpenAPI contract"
    )

    // Task reads satisfy the contract's required audit fields.
    expect(list[0]).toHaveProperty("createdBy", null)
    expect(list[0]).toHaveProperty("updatedBy", null)
  })

  it("filters, sorts, and paginates tasks via query params", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const filtered = await api("/api/tasks?q=author&_start=0&_end=10", {
      token: accessToken,
    })
    expect(filtered.status).toBe(200)
    const filteredList = (await filtered.json()) as Array<{ title: string }>
    expect(filteredList).toHaveLength(1)
    expect(filteredList[0]?.title).toBe("Author the OpenAPI contract")
    expect(filtered.headers.get("x-total-count")).toBe("1")

    const page = await api(
      "/api/tasks?_start=0&_end=5&_sort=title&_order=asc",
      { token: accessToken }
    )
    expect(page.status).toBe(200)
    const pageList = (await page.json()) as Array<{ title: string }>
    expect(pageList).toHaveLength(5)
    expect(page.headers.get("x-total-count")).toBe("150")

    const sorted = [...pageList.map((task) => task.title)].sort((a, b) =>
      a.localeCompare(b)
    )
    expect(pageList.map((task) => task.title)).toEqual(sorted)
  })

  it("filters by status, priority, assignee, and unassigned", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const byStatus = await api("/api/tasks?status=done", { token: accessToken })
    const statusList = (await byStatus.json()) as Array<{ status: string }>
    expect(statusList.length).toBe(38)
    expect(byStatus.headers.get("x-total-count")).toBe("38")
    for (const task of statusList) expect(task.status).toBe("done")

    const byPriority = await api("/api/tasks?priority=high", {
      token: accessToken,
    })
    const priorityList = (await byPriority.json()) as Array<{
      priority: string
    }>
    for (const task of priorityList) expect(task.priority).toBe("high")

    const byAssignee = await api("/api/tasks?assigneeId=usr_admin", {
      token: accessToken,
    })
    const assigneeList = (await byAssignee.json()) as Array<{
      assigneeId: string | null
    }>
    expect(assigneeList.length).toBeGreaterThan(0)
    for (const task of assigneeList) expect(task.assigneeId).toBe("usr_admin")

    const unassigned = await api("/api/tasks?assigneeId=unassigned", {
      token: accessToken,
    })
    const unassignedList = (await unassigned.json()) as Array<{
      assigneeId: string | null
    }>
    expect(unassignedList.length).toBeGreaterThan(0)
    for (const task of unassignedList) expect(task.assigneeId).toBeNull()
  })

  it("filters by repeated status values with OR semantics", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const res = await api("/api/tasks?status=todo&status=in-progress", {
      token: accessToken,
    })
    expect(res.status).toBe(200)

    const list = (await res.json()) as Array<{ status: string }>
    // todo 37 + in-progress 38 from the deterministic seed.
    expect(res.headers.get("x-total-count")).toBe("75")
    expect(list).toHaveLength(75)
    expect(new Set(list.map((task) => task.status))).toEqual(
      new Set(["todo", "in-progress"])
    )
  })

  it("rejects an invalid status value with 400", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    for (const path of [
      "/api/tasks?status=archived",
      "/api/tasks?status=todo&status=archived",
    ]) {
      const res = await api(path, { token: accessToken })
      expect(res.status).toBe(400)
      const body = (await res.json()) as { code: string }
      expect(body.code).toBe("invalid_request")
    }
  })

  it("filters by repeated priority values with OR semantics", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const res = await api("/api/tasks?priority=low&priority=high", {
      token: accessToken,
    })
    expect(res.status).toBe(200)

    const list = (await res.json()) as Array<{ priority: string }>
    // low 37 + high 38 from the deterministic seed.
    expect(res.headers.get("x-total-count")).toBe("75")
    expect(list).toHaveLength(75)
    expect(new Set(list.map((task) => task.priority))).toEqual(
      new Set(["low", "high"])
    )
  })

  it("filters by repeated assignees, treating unassigned as a missing assignee", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const withUnassigned = await api(
      "/api/tasks?assigneeId=usr_admin&assigneeId=unassigned",
      { token: accessToken }
    )
    expect(withUnassigned.status).toBe(200)
    const mixed = (await withUnassigned.json()) as Array<{
      assigneeId: string | null
    }>
    // usr_admin 60 + unassigned 30, no overlap.
    expect(withUnassigned.headers.get("x-total-count")).toBe("90")
    expect(mixed).toHaveLength(90)
    for (const task of mixed) {
      expect(task.assigneeId === null || task.assigneeId === "usr_admin").toBe(
        true
      )
    }

    const bothUsers = await api(
      "/api/tasks?assigneeId=usr_admin&assigneeId=usr_member",
      { token: accessToken }
    )
    expect(bothUsers.status).toBe(200)
    expect(bothUsers.headers.get("x-total-count")).toBe("120")
  })

  it("ignores an empty status parameter", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const res = await api("/api/tasks?status=", { token: accessToken })
    expect(res.status).toBe(200)
    expect(res.headers.get("x-total-count")).toBe("150")
    const list = (await res.json()) as Array<{ status: string }>
    expect(list).toHaveLength(150)
  })

  it("rejects an unknown assignee id with 400", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    for (const path of [
      "/api/tasks?assigneeId=usr_missing",
      "/api/tasks?assigneeId=usr_admin&assigneeId=usr_missing",
    ]) {
      const res = await api(path, { token: accessToken })
      expect(res.status).toBe(400)
      const body = (await res.json()) as { code: string }
      expect(body.code).toBe("invalid_request")
    }
  })

  it("rejects an invalid priority value with 400", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    for (const path of [
      "/api/tasks?priority=urgent",
      "/api/tasks?priority=low&priority=urgent",
    ]) {
      const res = await api(path, { token: accessToken })
      expect(res.status).toBe(400)
      const body = (await res.json()) as { code: string }
      expect(body.code).toBe("invalid_request")
    }
  })

  it("combines repeated priority values with another filter using AND", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const res = await api("/api/tasks?priority=low&priority=high&status=todo", {
      token: accessToken,
    })
    expect(res.status).toBe(200)

    const list = (await res.json()) as Array<{
      status: string
      priority: string
    }>
    // In the seed, every todo task is low priority and every high-priority
    // task is not todo, so only the 37 low/todo tasks match.
    expect(res.headers.get("x-total-count")).toBe("37")
    expect(list).toHaveLength(37)
    for (const task of list) {
      expect(task.status).toBe("todo")
      expect(task.priority).toBe("low")
    }
  })

  it("combines repeated status values with another filter using AND", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const res = await api(
      "/api/tasks?status=todo&status=in-progress&priority=medium",
      { token: accessToken }
    )
    expect(res.status).toBe(200)

    const list = (await res.json()) as Array<{
      status: string
      priority: string
    }>
    // Every in-progress task in the seed is medium priority; todo is low.
    expect(res.headers.get("x-total-count")).toBe("38")
    expect(list).toHaveLength(38)
    for (const task of list) {
      expect(["todo", "in-progress"]).toContain(task.status)
      expect(task.priority).toBe("medium")
    }
  })

  it("combines filters with AND", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/tasks?status=done&priority=high", {
      token: accessToken,
    })
    const list = (await res.json()) as Array<{
      status: string
      priority: string
    }>
    expect(list.length).toBeGreaterThan(0)
    for (const task of list) {
      expect(task.status).toBe("done")
      expect(task.priority).toBe("high")
    }
  })

  it("filters by an inclusive due-date range and excludes null due dates", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const exact = await api(
      "/api/tasks?dueDate_gte=2026-01-05T00:00:00.000Z&dueDate_lte=2026-01-05T23:59:59.999Z",
      { token: accessToken }
    )
    const exactList = (await exact.json()) as Array<{ dueDate: string | null }>
    expect(exactList).toHaveLength(1)
    expect(exactList[0]?.dueDate).toBe("2026-01-05T12:00:00.000Z")

    const range = await api(
      "/api/tasks?dueDate_gte=2026-01-05T00:00:00.000Z&dueDate_lte=2026-01-10T23:59:59.999Z",
      { token: accessToken }
    )
    const rangeList = (await range.json()) as Array<{ dueDate: string | null }>
    expect(rangeList.length).toBeGreaterThan(0)
    for (const task of rangeList) {
      expect(task.dueDate).not.toBeNull()
      expect(task.dueDate! >= "2026-01-05T00:00:00.000Z").toBe(true)
      expect(task.dueDate! <= "2026-01-10T23:59:59.999Z").toBe(true)
    }
  })

  it("rejects date-only due-date bounds", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    for (const query of ["dueDate_gte=2026-01-05", "dueDate_lte=2026-01-05"]) {
      const res = await api(`/api/tasks?${query}`, { token: accessToken })
      expect(res.status).toBe(400)
    }
  })

  it("filters by datetime bounds as instants", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const inclusive = await api(
      "/api/tasks?dueDate_gte=2026-01-05T00:00:00.000Z&dueDate_lte=2026-01-05T12:00:00.000Z",
      { token: accessToken }
    )
    expect(inclusive.status).toBe(200)
    const included = (await inclusive.json()) as Array<{ dueDate: string }>
    expect(included.map((task) => task.dueDate)).toContain(
      "2026-01-05T12:00:00.000Z"
    )

    const exclusive = await api(
      "/api/tasks?dueDate_gte=2026-01-05T00:00:00.000Z&dueDate_lte=2026-01-05T11:59:59.999Z",
      { token: accessToken }
    )
    expect(exclusive.status).toBe(200)
    const excluded = (await exclusive.json()) as Array<{ dueDate: string }>
    expect(excluded.map((task) => task.dueDate)).not.toContain(
      "2026-01-05T12:00:00.000Z"
    )
  })

  it("normalizes legacy date-only records to local midnight on read", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    await tasks.create({
      id: "tsk_legacy_read",
      title: "Legacy due-date record",
      description: null,
      status: "todo",
      priority: null,
      assigneeId: null,
      dueDate: "2026-02-01",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })

    const res = await api("/api/tasks?q=legacy+due-date+record", {
      token: accessToken,
    })
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{ dueDate: string | null }>
    expect(list).toHaveLength(1)
    expect(list[0]?.dueDate).toBe("2026-02-01T00:00:00.000Z")
  })

  it("sorts due dates as instants, including legacy date-only values", async () => {
    process.env.TZ = "Asia/Ho_Chi_Minh"
    const { accessToken } = await login("admin@example.com", "adminpass")
    // In +07:00, legacy 2026-01-05 is 2026-01-04T17:00Z, before the instant.
    await tasks.create({
      id: "tsk_sort_legacy",
      title: "Sort due legacy",
      description: null,
      status: "todo",
      priority: null,
      assigneeId: null,
      dueDate: "2026-01-05",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    await tasks.create({
      id: "tsk_sort_instant",
      title: "Sort due instant",
      description: null,
      status: "todo",
      priority: null,
      assigneeId: null,
      dueDate: "2026-01-04T20:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })

    const res = await api("/api/tasks?q=sort+due&_sort=dueDate&_order=asc", {
      token: accessToken,
    })
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{
      id: string
      dueDate: string | null
    }>
    expect(list.map((task) => task.id)).toEqual([
      "tsk_sort_legacy",
      "tsk_sort_instant",
    ])
    expect(list[0]?.dueDate).toBe("2026-01-04T17:00:00.000Z")
  })

  it("requires auth to bulk update (401)", async () => {
    const res = await api("/api/tasks/bulk", {
      method: "PATCH",
      body: { ids: ["tsk_001"], status: "done" },
    })
    expect(res.status).toBe(401)
  })

  it("rejects a bulk update without any field (400)", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/tasks/bulk", {
      method: "PATCH",
      token: accessToken,
      body: { ids: ["tsk_001"] },
    })
    expect(res.status).toBe(400)
  })

  it("bulk-updates tasks and reports missing ids as failed", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/tasks/bulk", {
      method: "PATCH",
      token: accessToken,
      body: { ids: ["tsk_001", "tsk_002", "missing"], status: "done" },
    })
    expect(res.status).toBe(200)
    const result = (await res.json()) as {
      updated: number
      failed: { id: string; reason: string }[]
    }
    expect(result.updated).toBe(2)
    expect(result.failed).toEqual([{ id: "missing", reason: "not_found" }])
  })

  it("lets a member bulk-update only their own tasks", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/tasks/bulk", {
      method: "PATCH",
      token: accessToken,
      body: { ids: ["tsk_001", "tsk_002"], status: "blocked" },
    })
    expect(res.status).toBe(200)
    const result = (await res.json()) as {
      updated: number
      failed: { id: string; reason: string }[]
    }
    expect(result.updated).toBe(1)
    expect(result.failed).toEqual([{ id: "tsk_001", reason: "forbidden" }])
  })

  it("clears priority and assignee with null in a bulk update", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/tasks/bulk", {
      method: "PATCH",
      token: accessToken,
      body: { ids: ["tsk_001"], priority: null, assigneeId: null },
    })
    expect(res.status).toBe(200)
    const result = (await res.json()) as { updated: number }
    expect(result.updated).toBe(1)

    const after = await api("/api/tasks?q=author", { token: accessToken })
    const list = (await after.json()) as Array<{
      id: string
      priority: string | null
      assigneeId: string | null
    }>
    const task = list.find((item) => item.id === "tsk_001")
    expect(task?.priority).toBeNull()
    expect(task?.assigneeId).toBeNull()
  })

  it("sets and clears dueDate in a bulk update", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const set = await api("/api/tasks/bulk", {
      method: "PATCH",
      token: accessToken,
      body: { ids: ["tsk_001"], dueDate: "2026-06-01T12:00:00.000Z" },
    })
    expect(set.status).toBe(200)

    const afterSet = await api("/api/tasks?q=author", { token: accessToken })
    const setList = (await afterSet.json()) as Array<{
      id: string
      dueDate: string | null
    }>
    expect(setList.find((item) => item.id === "tsk_001")?.dueDate).toBe(
      "2026-06-01T12:00:00.000Z"
    )

    const clear = await api("/api/tasks/bulk", {
      method: "PATCH",
      token: accessToken,
      body: { ids: ["tsk_001"], dueDate: null },
    })
    expect(clear.status).toBe(200)

    const afterClear = await api("/api/tasks?q=author", { token: accessToken })
    const clearList = (await afterClear.json()) as Array<{
      id: string
      dueDate: string | null
    }>
    expect(clearList.find((item) => item.id === "tsk_001")?.dueDate).toBeNull()
  })

  it("rejects a date-only dueDate in a bulk update", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/tasks/bulk", {
      method: "PATCH",
      token: accessToken,
      body: { ids: ["tsk_001"], dueDate: "2026-06-01" },
    })
    expect(res.status).toBe(400)
  })

  it("creates a task assigned to the creator", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/tasks", {
      method: "POST",
      token: accessToken,
      body: { title: "Write smoke tests" },
    })
    expect(res.status).toBe(201)
    const task = (await res.json()) as {
      id: string
      title: string
      assigneeId: string
      status: string
    }
    expect(task.title).toBe("Write smoke tests")
    expect(task.assigneeId).toBe("usr_member")
    expect(task.status).toBe("todo")
  })

  it("creates an unassigned task when assigneeId is null", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/tasks", {
      method: "POST",
      token: accessToken,
      body: { title: "Unassigned task", assigneeId: null },
    })
    expect(res.status).toBe(201)
    const task = (await res.json()) as { assigneeId: string | null }
    expect(task.assigneeId).toBeNull()
  })

  it("rejects a date-only dueDate on create", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/tasks", {
      method: "POST",
      token: accessToken,
      body: { title: "Date-only due date", dueDate: "2026-06-01" },
    })
    expect(res.status).toBe(400)
  })

  it("stores a created task's dueDate as a UTC instant", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const instant = await api("/api/tasks", {
      method: "POST",
      token: accessToken,
      body: { title: "Instant due date", dueDate: "2026-06-01T09:30:00+07:00" },
    })
    expect(instant.status).toBe(201)
    const instantTask = (await instant.json()) as { dueDate: string | null }
    expect(instantTask.dueDate).toBe("2026-06-01T02:30:00.000Z")
  })

  it("rejects an invalid dueDate on create", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/tasks", {
      method: "POST",
      token: accessToken,
      body: { title: "Bad due date", dueDate: "not-a-date" },
    })
    expect(res.status).toBe(400)
  })

  it("rejects a date-only dueDate on update", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/tasks/tsk_002", {
      method: "PATCH",
      token: accessToken,
      body: { dueDate: "2026-06-01" },
    })
    expect(res.status).toBe(400)
  })

  it("stores an updated dueDate as a UTC instant and clears it with null", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const updated = await api("/api/tasks/tsk_002", {
      method: "PATCH",
      token: accessToken,
      body: { dueDate: "2026-06-01T12:00:00.000Z" },
    })
    expect(updated.status).toBe(200)
    expect(((await updated.json()) as { dueDate: string | null }).dueDate).toBe(
      "2026-06-01T12:00:00.000Z"
    )

    const cleared = await api("/api/tasks/tsk_002", {
      method: "PATCH",
      token: accessToken,
      body: { dueDate: null },
    })
    expect(cleared.status).toBe(200)
    expect(((await cleared.json()) as { dueDate: string | null }).dueDate).toBe(
      null
    )
  })

  it("lets a member update their own task", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/tasks/tsk_002", {
      method: "PATCH",
      token: accessToken,
      body: { status: "done" },
    })
    expect(res.status).toBe(200)
    const task = (await res.json()) as { status: string }
    expect(task.status).toBe("done")
  })

  it("lets a user clear a task's priority to null (nullable field)", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/tasks/tsk_002", {
      method: "PATCH",
      token: accessToken,
      body: { priority: null },
    })
    expect(res.status).toBe(200)
    const task = (await res.json()) as { priority: string | null }
    expect(task.priority).toBeNull()
  })

  it("forbids a member from updating another user's task (403)", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/tasks/tsk_001", {
      method: "PATCH",
      token: accessToken,
      body: { title: "Hijack" },
    })
    expect(res.status).toBe(403)
  })

  it("lets an admin update any task", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/tasks/tsk_002", {
      method: "PATCH",
      token: accessToken,
      body: { title: "Renamed by admin" },
    })
    expect(res.status).toBe(200)
    const task = (await res.json()) as { title: string }
    expect(task.title).toBe("Renamed by admin")
  })

  it("forbids a member from deleting another user's task (403)", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/tasks/tsk_001", {
      method: "DELETE",
      token: accessToken,
    })
    expect(res.status).toBe(403)
  })

  it("lets an admin delete any task", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/tasks/tsk_001", {
      method: "DELETE",
      token: accessToken,
    })
    expect(res.status).toBe(204)
  })
})

interface RoleRow {
  id: string
  title: string
  description: string | null
  status: "active" | "inactive"
  createdAt: string
  updatedAt: string
  createdBy: string | null
  updatedBy: string | null
}

describe("roles", () => {
  it("requires auth to list roles (401)", async () => {
    const res = await api("/api/roles")
    expect(res.status).toBe(401)
  })

  it("seeds exactly 8 roles, including inactive ones, for an authenticated caller", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/roles", { token: accessToken })
    expect(res.status).toBe(200)
    expect(res.headers.get("x-total-count")).toBe("8")

    const list = (await res.json()) as RoleRow[]
    expect(list).toHaveLength(8)
    expect(list.map((role) => role.id)).toEqual(
      expect.arrayContaining(["rol_admin", "rol_member"])
    )
    expect(
      list
        .filter((role) => role.id === "rol_admin" || role.id === "rol_member")
        .map((role) => role.title)
        .sort()
    ).toEqual(["Administrator", "Member"])
    // No implicit status filter: inactive Roles are part of the default list.
    expect(new Set(list.map((role) => role.status))).toEqual(
      new Set(["active", "inactive"])
    )
    for (const role of list) {
      expect(role).toHaveProperty("description")
      expect(role).toHaveProperty("createdAt")
      expect(role).toHaveProperty("updatedAt")
    }
  })

  it("restores the 8-role seed when the store resets", async () => {
    await roles.create({
      id: "rol_extra",
      title: "Extra Role",
      description: null,
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    expect(roles.all()).toHaveLength(9)

    await resetDb()
    expect(roles.all()).toHaveLength(8)
  })

  it("paginates with _start/_end and reports the pre-pagination total", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const first = await api("/api/roles?_start=0&_end=4", {
      token: accessToken,
    })
    expect(first.status).toBe(200)
    expect(first.headers.get("x-total-count")).toBe("8")
    const firstPage = (await first.json()) as RoleRow[]
    expect(firstPage).toHaveLength(4)

    const second = await api("/api/roles?_start=4&_end=8", {
      token: accessToken,
    })
    expect(second.status).toBe(200)
    expect(second.headers.get("x-total-count")).toBe("8")
    const secondPage = (await second.json()) as RoleRow[]
    expect(secondPage).toHaveLength(4)
    expect(secondPage.map((role) => role.id)).not.toEqual(
      expect.arrayContaining(firstPage.map((role) => role.id))
    )
  })

  it("sorts by title ascending and descending", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const asc = await api("/api/roles?_sort=title&_order=asc", {
      token: accessToken,
    })
    expect(asc.status).toBe(200)
    const ascTitles = ((await asc.json()) as RoleRow[]).map(
      (role) => role.title
    )
    expect(ascTitles).toHaveLength(8)
    expect(ascTitles).toEqual([...ascTitles].sort((a, b) => a.localeCompare(b)))
    expect(ascTitles[0]).toBe("Administrator")
    expect(ascTitles.at(-1)).toBe("Writer")

    const desc = await api("/api/roles?_sort=title&_order=desc", {
      token: accessToken,
    })
    expect(desc.status).toBe(200)
    const descTitles = ((await desc.json()) as RoleRow[]).map(
      (role) => role.title
    )
    expect(descTitles).toEqual([...ascTitles].reverse())
    expect(descTitles[0]).toBe("Writer")
    expect(descTitles.at(-1)).toBe("Administrator")
  })

  it("sorts by status ascending and descending", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const asc = await api("/api/roles?_sort=status&_order=asc", {
      token: accessToken,
    })
    expect(asc.status).toBe(200)
    const ascList = (await asc.json()) as RoleRow[]
    expect(ascList).toHaveLength(8)
    const firstInactive = ascList.findIndex(
      (role) => role.status === "inactive"
    )
    expect(
      ascList.slice(0, firstInactive).every((r) => r.status === "active")
    ).toBe(true)
    expect(
      ascList.slice(firstInactive).every((r) => r.status === "inactive")
    ).toBe(true)

    const desc = await api("/api/roles?_sort=status&_order=desc", {
      token: accessToken,
    })
    const descList = (await desc.json()) as RoleRow[]
    expect(descList[0]?.status).toBe("inactive")
    expect(descList.at(-1)?.status).toBe("active")
  })

  it("sorts by createdAt and updatedAt as instants", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const created = await api("/api/roles?_sort=createdAt&_order=asc", {
      token: accessToken,
    })
    const createdList = (await created.json()) as RoleRow[]
    expect(createdList[0]?.id).toBe("rol_admin")
    expect(createdList[1]?.id).toBe("rol_member")
    for (let i = 1; i < createdList.length; i++) {
      expect(
        Date.parse(createdList[i]!.createdAt) >=
          Date.parse(createdList[i - 1]!.createdAt)
      ).toBe(true)
    }

    const updatedDesc = await api("/api/roles?_sort=updatedAt&_order=desc", {
      token: accessToken,
    })
    const updatedList = (await updatedDesc.json()) as RoleRow[]
    expect(updatedList[0]?.id).toBe("rol_member")
    expect(updatedList[1]?.id).toBe("rol_admin")
    for (let i = 1; i < updatedList.length; i++) {
      expect(
        Date.parse(updatedList[i]!.updatedAt) <=
          Date.parse(updatedList[i - 1]!.updatedAt)
      ).toBe(true)
    }
  })

  it("falls back to a safe default for an unknown sort field", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const fallback = await api("/api/roles?_sort=unknown&_order=asc", {
      token: accessToken,
    })
    expect(fallback.status).toBe(200)
    const fallbackTitles = ((await fallback.json()) as RoleRow[]).map(
      (role) => role.title
    )
    expect(fallbackTitles).toEqual(
      [...fallbackTitles].sort((a, b) => a.localeCompare(b))
    )
  })

  it("filters by a case-insensitive title contains match", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const lower = await api("/api/roles?title_like=er", {
      token: accessToken,
    })
    expect(lower.status).toBe(200)
    expect(lower.headers.get("x-total-count")).toBe("7")
    const lowerList = (await lower.json()) as RoleRow[]
    expect(lowerList).toHaveLength(7)
    for (const role of lowerList) {
      expect(role.title.toLowerCase()).toContain("er")
    }

    const upper = await api("/api/roles?title_like=MANAGER", {
      token: accessToken,
    })
    expect(upper.status).toBe(200)
    expect(upper.headers.get("x-total-count")).toBe("1")

    const none = await api("/api/roles?title_like=no-such-role", {
      token: accessToken,
    })
    expect(none.status).toBe(200)
    expect(none.headers.get("x-total-count")).toBe("0")
  })

  it("filters by a case-insensitive description contains match", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const res = await api("/api/roles?description_like=THE", {
      token: accessToken,
    })
    expect(res.status).toBe(200)
    expect(res.headers.get("x-total-count")).toBe("4")
    const list = (await res.json()) as RoleRow[]
    expect(list).toHaveLength(4)
    for (const role of list) {
      expect(role.description?.toLowerCase()).toContain("the")
    }
  })

  it("filters by an inclusive createdAt range", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const exact = await api(
      "/api/roles?createdAt_gte=2026-01-07T09:00:00.000Z&createdAt_lte=2026-01-07T09:00:00.000Z",
      { token: accessToken }
    )
    expect(exact.status).toBe(200)
    const exactList = (await exact.json()) as RoleRow[]
    expect(exactList.map((role) => role.id)).toEqual(["rol_developer"])

    const range = await api(
      "/api/roles?createdAt_gte=2026-01-05T09:00:00.000Z&createdAt_lte=2026-01-07T09:00:00.000Z",
      { token: accessToken }
    )
    expect(range.status).toBe(200)
    expect(range.headers.get("x-total-count")).toBe("3")
    const rangeList = (await range.json()) as RoleRow[]
    expect(rangeList).toHaveLength(3)
    for (const role of rangeList) {
      expect(Date.parse(role.createdAt)).toBeGreaterThanOrEqual(
        Date.parse("2026-01-05T09:00:00.000Z")
      )
      expect(Date.parse(role.createdAt)).toBeLessThanOrEqual(
        Date.parse("2026-01-07T09:00:00.000Z")
      )
    }
  })

  it("filters by an inclusive updatedAt range", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const exact = await api(
      "/api/roles?updatedAt_gte=2026-01-12T09:00:00.000Z&updatedAt_lte=2026-01-12T09:00:00.000Z",
      { token: accessToken }
    )
    expect(exact.status).toBe(200)
    const exactList = (await exact.json()) as RoleRow[]
    expect(exactList.map((role) => role.id)).toEqual(["rol_leader"])

    const range = await api(
      "/api/roles?updatedAt_gte=2026-01-11T09:00:00.000Z&updatedAt_lte=2026-01-13T09:00:00.000Z",
      { token: accessToken }
    )
    expect(range.status).toBe(200)
    expect(range.headers.get("x-total-count")).toBe("3")
  })

  it("filters by status", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const active = await api("/api/roles?status=active", {
      token: accessToken,
    })
    expect(active.status).toBe(200)
    expect(active.headers.get("x-total-count")).toBe("7")
    const activeList = (await active.json()) as RoleRow[]
    for (const role of activeList) expect(role.status).toBe("active")

    const inactive = await api("/api/roles?status=inactive", {
      token: accessToken,
    })
    expect(inactive.status).toBe(200)
    expect(inactive.headers.get("x-total-count")).toBe("1")
    const inactiveList = (await inactive.json()) as RoleRow[]
    for (const role of inactiveList) expect(role.status).toBe("inactive")

    // A repeated parameter matches any of the listed statuses (OR).
    const either = await api("/api/roles?status=active&status=inactive", {
      token: accessToken,
    })
    expect(either.status).toBe(200)
    expect(either.headers.get("x-total-count")).toBe("8")
  })

  it("ignores an empty status parameter", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/roles?status=", { token: accessToken })
    expect(res.status).toBe(200)
    expect(res.headers.get("x-total-count")).toBe("8")
  })

  it("combines filters with AND semantics", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const titleAndStatus = await api(
      "/api/roles?title_like=er&status=inactive",
      { token: accessToken }
    )
    expect(titleAndStatus.status).toBe(200)
    expect(titleAndStatus.headers.get("x-total-count")).toBe("1")

    const dateAndStatus = await api(
      "/api/roles?createdAt_gte=2026-01-05T09:00:00.000Z&createdAt_lte=2026-01-07T09:00:00.000Z&status=active",
      { token: accessToken }
    )
    expect(dateAndStatus.status).toBe(200)
    expect(dateAndStatus.headers.get("x-total-count")).toBe("3")

    const threeFilters = await api(
      "/api/roles?title_like=er&description_like=the&status=active",
      { token: accessToken }
    )
    expect(threeFilters.status).toBe(200)
    expect(threeFilters.headers.get("x-total-count")).toBe("4")
  })

  it("rejects an invalid status or date bound with 400", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    for (const path of [
      "/api/roles?status=archived",
      "/api/roles?status=active&status=archived",
      "/api/roles?createdAt_gte=not-a-date",
      "/api/roles?createdAt_lte=2026-01-05",
      "/api/roles?updatedAt_gte=not-a-date",
      "/api/roles?updatedAt_lte=2026-01-05",
    ]) {
      const res = await api(path, { token: accessToken })
      expect(res.status).toBe(400)
      const body = (await res.json()) as { code: string }
      expect(body.code).toBe("invalid_request")
    }
  })

  it("returns a role by id for any authenticated caller", async () => {
    const member = await login("member@example.com", "memberpass")
    const res = await api("/api/roles/rol_admin", {
      token: member.accessToken,
    })
    expect(res.status).toBe(200)
    const role = (await res.json()) as RoleRow
    expect(role).toMatchObject({
      id: "rol_admin",
      title: "Administrator",
      status: "active",
    })
    expect(typeof role.createdAt).toBe("string")
    expect(typeof role.updatedAt).toBe("string")

    // Role reads satisfy the contract's required audit fields.
    expect(role.createdBy).toBeNull()
    expect(role.updatedBy).toBeNull()
  })

  it("requires auth to read a role detail (401)", async () => {
    const res = await api("/api/roles/rol_admin")
    expect(res.status).toBe(401)
  })

  it("returns 404 for an unknown role", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/roles/rol_missing", { token: accessToken })
    expect(res.status).toBe(404)
    const body = (await res.json()) as { code: string }
    expect(body.code).toBe("not_found")
  })
})

interface RoleWrite {
  method: string
  path: string
  body?: unknown
}

const roleWrites: RoleWrite[] = [
  { method: "POST", path: "/api/roles", body: { title: "New Role" } },
  {
    method: "PATCH",
    path: "/api/roles/rol_manager",
    body: { description: "Changed" },
  },
  {
    method: "PATCH",
    path: "/api/roles/bulk",
    body: { ids: ["rol_manager"], status: "active" },
  },
  {
    method: "POST",
    path: "/api/roles/bulk-delete",
    body: { ids: ["rol_manager"] },
  },
  { method: "DELETE", path: "/api/roles/rol_manager" },
]

describe("role writes", () => {
  it("rejects anonymous writes with 401", async () => {
    for (const write of roleWrites) {
      const res = await api(write.path, {
        method: write.method,
        body: write.body,
      })
      expect([write.method, write.path, res.status]).toEqual([
        write.method,
        write.path,
        401,
      ])
    }
  })

  it("rejects member writes with 403", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    for (const write of roleWrites) {
      const res = await api(write.path, {
        method: write.method,
        token: accessToken,
        body: write.body,
      })
      expect([write.method, write.path, res.status]).toEqual([
        write.method,
        write.path,
        403,
      ])
      const body = (await res.json()) as { code: string }
      expect(body.code).toBe("forbidden")
    }
    // The rejected writes left every seeded role untouched.
    expect(roles.all()).toHaveLength(8)
  })

  describe("create", () => {
    it("creates a role with a trimmed title, default active status, and server-managed fields", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const before = Date.now()

      const res = await api("/api/roles", {
        method: "POST",
        token: accessToken,
        body: { title: "  Support Lead  " },
      })
      expect(res.status).toBe(201)
      const role = (await res.json()) as RoleRow
      expect(role.title).toBe("Support Lead")
      expect(role.description).toBeNull()
      expect(role.status).toBe("active")
      expect(role.id).toMatch(/^rol_[0-9a-f-]{36}$/)
      expect(role.createdAt).toBe(role.updatedAt)
      expect(Date.parse(role.createdAt)).toBeGreaterThanOrEqual(before)
      expect(Date.parse(role.createdAt)).toBeLessThanOrEqual(Date.now())

      const list = await api("/api/roles?title_like=support%20lead", {
        token: accessToken,
      })
      const rows = (await list.json()) as RoleRow[]
      expect(rows.map((row) => row.id)).toEqual([role.id])
    })

    it("trims the description and stores a blank description as null", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")

      const withText = await api("/api/roles", {
        method: "POST",
        token: accessToken,
        body: { title: "Ops", description: "  Owns operations.  " },
      })
      expect(withText.status).toBe(201)
      expect(((await withText.json()) as RoleRow).description).toBe(
        "Owns operations."
      )

      const blank = await api("/api/roles", {
        method: "POST",
        token: accessToken,
        body: { title: "Blank", description: "   " },
      })
      expect(blank.status).toBe(201)
      expect(((await blank.json()) as RoleRow).description).toBeNull()

      const explicitNull = await api("/api/roles", {
        method: "POST",
        token: accessToken,
        body: { title: "Explicit Null", description: null },
      })
      expect(explicitNull.status).toBe(201)
      expect(((await explicitNull.json()) as RoleRow).description).toBeNull()
    })

    it("accepts an explicit inactive status", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/roles", {
        method: "POST",
        token: accessToken,
        body: { title: "Retired", status: "inactive" },
      })
      expect(res.status).toBe(201)
      expect(((await res.json()) as RoleRow).status).toBe("inactive")
    })

    it("rejects blank, whitespace-only, non-string, and over-100 titles with 400", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      for (const title of ["", "   ", 42, "x".repeat(101)]) {
        const res = await api("/api/roles", {
          method: "POST",
          token: accessToken,
          body: { title },
        })
        expect(res.status).toBe(400)
        const body = (await res.json()) as { code: string }
        expect(body.code).toBe("invalid_request")
      }
    })

    it("accepts a title of exactly 100 characters after trimming", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/roles", {
        method: "POST",
        token: accessToken,
        body: { title: `  ${"x".repeat(100)}  ` },
      })
      expect(res.status).toBe(201)
      expect(((await res.json()) as RoleRow).title).toBe("x".repeat(100))
    })

    it("rejects an over-500 description but accepts exactly 500", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")

      const tooLong = await api("/api/roles", {
        method: "POST",
        token: accessToken,
        body: { title: "Too Long", description: "d".repeat(501) },
      })
      expect(tooLong.status).toBe(400)

      const max = await api("/api/roles", {
        method: "POST",
        token: accessToken,
        body: { title: "At Max", description: `  ${"d".repeat(500)}  ` },
      })
      expect(max.status).toBe(201)
      expect(((await max.json()) as RoleRow).description).toBe("d".repeat(500))
    })

    it("rejects an invalid status with 400", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/roles", {
        method: "POST",
        token: accessToken,
        body: { title: "Bad Status", status: "archived" },
      })
      expect(res.status).toBe(400)
    })

    it("rejects a duplicate title case-insensitively after trimming with 409", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      for (const title of ["Administrator", "  administrator  "]) {
        const res = await api("/api/roles", {
          method: "POST",
          token: accessToken,
          body: { title },
        })
        expect(res.status).toBe(409)
        const body = (await res.json()) as { code: string }
        expect(body.code).toBe("duplicate_title")
      }
    })

    it("ignores client-supplied ids and timestamps on create", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/roles", {
        method: "POST",
        token: accessToken,
        body: {
          id: "rol_client",
          createdAt: "2000-01-01T00:00:00.000Z",
          updatedAt: "2000-01-01T00:00:00.000Z",
          title: "Client Fields",
        },
      })
      expect(res.status).toBe(201)
      const role = (await res.json()) as RoleRow
      expect(role.id).not.toBe("rol_client")
      expect(role.id).toMatch(/^rol_[0-9a-f-]{36}$/)
      expect(Date.parse(role.createdAt)).toBeGreaterThan(
        Date.parse("2020-01-01T00:00:00.000Z")
      )
      expect(role.updatedAt).toBe(role.createdAt)
    })
  })

  describe("update", () => {
    it("changes only supplied fields and refreshes updatedAt", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const beforeRes = await api("/api/roles/rol_manager", {
        token: accessToken,
      })
      const before = (await beforeRes.json()) as RoleRow
      expect(before.title).toBe("Manager")
      expect(before.status).toBe("active")

      const res = await api("/api/roles/rol_manager", {
        method: "PATCH",
        token: accessToken,
        body: { description: "  New description  " },
      })
      expect(res.status).toBe(200)
      const updated = (await res.json()) as RoleRow
      expect(updated.title).toBe(before.title)
      expect(updated.status).toBe(before.status)
      expect(updated.description).toBe("New description")
      expect(updated.createdAt).toBe(before.createdAt)
      expect(Date.parse(updated.updatedAt)).toBeGreaterThan(
        Date.parse(before.updatedAt)
      )

      const stored = await api("/api/roles/rol_manager", {
        token: accessToken,
      })
      expect(((await stored.json()) as RoleRow).description).toBe(
        "New description"
      )
    })

    it("trims a new title and stores a blank description as null", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/roles/rol_leader", {
        method: "PATCH",
        token: accessToken,
        body: { title: "  Renamed Role  ", description: "   " },
      })
      expect(res.status).toBe(200)
      const updated = (await res.json()) as RoleRow
      expect(updated.title).toBe("Renamed Role")
      expect(updated.description).toBeNull()
    })

    it("cannot change the id or createdAt", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const beforeRes = await api("/api/roles/rol_developer", {
        token: accessToken,
      })
      const before = (await beforeRes.json()) as RoleRow

      const res = await api("/api/roles/rol_developer", {
        method: "PATCH",
        token: accessToken,
        body: {
          id: "rol_hijacked",
          createdAt: "2000-01-01T00:00:00.000Z",
          description: "Id immutable",
        },
      })
      expect(res.status).toBe(200)
      const updated = (await res.json()) as RoleRow
      expect(updated.id).toBe("rol_developer")
      expect(updated.createdAt).toBe(before.createdAt)
    })

    it("returns 404 for a missing role", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/roles/rol_missing", {
        method: "PATCH",
        token: accessToken,
        body: { description: "Nope" },
      })
      expect(res.status).toBe(404)
      expect(((await res.json()) as { code: string }).code).toBe("not_found")
    })

    it("rejects invalid title, description, and status values with 400", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      for (const body of [
        { title: "   " },
        { title: 42 },
        { title: "x".repeat(101) },
        { description: 42 },
        { description: "d".repeat(501) },
        { status: "archived" },
      ]) {
        const res = await api("/api/roles/rol_designer", {
          method: "PATCH",
          token: accessToken,
          body,
        })
        expect(res.status).toBe(400)
        expect(((await res.json()) as { code: string }).code).toBe(
          "invalid_request"
        )
      }
    })

    it("rejects a duplicate title case-insensitively but allows its own title", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")

      const own = await api("/api/roles/rol_tester", {
        method: "PATCH",
        token: accessToken,
        body: { title: "tester" },
      })
      expect(own.status).toBe(200)

      const duplicate = await api("/api/roles/rol_tester", {
        method: "PATCH",
        token: accessToken,
        body: { title: "  ADMINISTRATOR  " },
      })
      expect(duplicate.status).toBe(409)
      expect(((await duplicate.json()) as { code: string }).code).toBe(
        "duplicate_title"
      )
    })

    it("edits a System Role's title and description but refuses to deactivate it", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")

      const edit = await api("/api/roles/rol_admin", {
        method: "PATCH",
        token: accessToken,
        body: {
          title: "Chief Administrator",
          description: "  Runs the place.  ",
          id: "rol_other",
        },
      })
      expect(edit.status).toBe(200)
      const edited = (await edit.json()) as RoleRow
      expect(edited.id).toBe("rol_admin")
      expect(edited.title).toBe("Chief Administrator")
      expect(edited.description).toBe("Runs the place.")
      expect(edited.status).toBe("active")

      const deactivate = await api("/api/roles/rol_admin", {
        method: "PATCH",
        token: accessToken,
        body: { status: "inactive" },
      })
      expect(deactivate.status).toBe(409)
      expect(((await deactivate.json()) as { code: string }).code).toBe(
        "system_role"
      )
    })
  })

  describe("delete", () => {
    it("deletes a demo role that no user holds", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")

      const res = await api("/api/roles/rol_writer", {
        method: "DELETE",
        token: accessToken,
      })
      expect(res.status).toBe(204)

      const gone = await api("/api/roles/rol_writer", { token: accessToken })
      expect(gone.status).toBe(404)
      expect(roles.all()).toHaveLength(7)
    })

    it("returns 404 for a missing role", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/roles/rol_missing", {
        method: "DELETE",
        token: accessToken,
      })
      expect(res.status).toBe(404)
      expect(((await res.json()) as { code: string }).code).toBe("not_found")
    })

    it("refuses to delete a role held by a user", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      await users.create({
        id: "usr_holder",
        name: "Role Holder",
        email: "holder@example.com",
        roleIds: ["rol_developer"],
        password: "holderpass",
        createdAt: "2026-01-01T00:00:00.000Z",
      })

      const res = await api("/api/roles/rol_developer", {
        method: "DELETE",
        token: accessToken,
      })
      expect(res.status).toBe(409)
      expect(((await res.json()) as { code: string }).code).toBe("referenced")
      expect(
        roles.findFirst((query) => query.where({ id: "rol_developer" }))
      ).toBeDefined()
    })

    it("refuses to delete a System Role", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      for (const id of ["rol_admin", "rol_member"]) {
        const res = await api(`/api/roles/${id}`, {
          method: "DELETE",
          token: accessToken,
        })
        expect(res.status).toBe(409)
        expect(((await res.json()) as { code: string }).code).toBe(
          "system_role"
        )
      }
      expect(roles.all()).toHaveLength(8)
    })
  })

  describe("bulk update", () => {
    it("updates only the supplied fields on each role and refreshes updatedAt", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const beforeRes = await api("/api/roles/rol_manager", {
        token: accessToken,
      })
      const before = (await beforeRes.json()) as RoleRow

      const res = await api("/api/roles/bulk", {
        method: "PATCH",
        token: accessToken,
        body: {
          ids: ["rol_manager", "rol_leader"],
          description: "  Bulk description  ",
          status: "inactive",
        },
      })
      expect(res.status).toBe(200)
      const result = (await res.json()) as {
        updated: number
        failed: { id: string; reason: string }[]
      }
      expect(result).toEqual({ updated: 2, failed: [] })

      const one = (await (
        await api("/api/roles/rol_manager", { token: accessToken })
      ).json()) as RoleRow
      expect(one.title).toBe(before.title)
      expect(one.description).toBe("Bulk description")
      expect(one.status).toBe("inactive")
      expect(one.createdAt).toBe(before.createdAt)
      expect(Date.parse(one.updatedAt)).toBeGreaterThan(
        Date.parse(before.updatedAt)
      )
    })

    it("clears a description with null without touching status", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const beforeRes = await api("/api/roles/rol_developer", {
        token: accessToken,
      })
      const before = (await beforeRes.json()) as RoleRow
      expect(before.description).not.toBeNull()

      const res = await api("/api/roles/bulk", {
        method: "PATCH",
        token: accessToken,
        body: { ids: ["rol_developer"], description: null },
      })
      expect(res.status).toBe(200)
      expect((await res.json()) as unknown).toEqual({
        updated: 1,
        failed: [],
      })

      const after = (await (
        await api("/api/roles/rol_developer", { token: accessToken })
      ).json()) as RoleRow
      expect(after.description).toBeNull()
      expect(after.status).toBe(before.status)
    })

    it("reports not_found and system_role failures per row", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/roles/bulk", {
        method: "PATCH",
        token: accessToken,
        body: {
          ids: ["rol_manager", "rol_missing", "rol_admin"],
          status: "inactive",
        },
      })
      expect(res.status).toBe(200)
      expect((await res.json()) as unknown).toEqual({
        updated: 1,
        failed: [
          { id: "rol_missing", reason: "not_found" },
          { id: "rol_admin", reason: "system_role" },
        ],
      })

      const updated = (await (
        await api("/api/roles/rol_manager", { token: accessToken })
      ).json()) as RoleRow
      expect(updated.status).toBe("inactive")
      const system = (await (
        await api("/api/roles/rol_admin", { token: accessToken })
      ).json()) as RoleRow
      expect(system.status).toBe("active")
    })

    it("reports an over-length description as a per-row validation failure", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/roles/bulk", {
        method: "PATCH",
        token: accessToken,
        body: {
          ids: ["rol_manager", "rol_missing"],
          description: "d".repeat(501),
        },
      })
      expect(res.status).toBe(200)
      expect((await res.json()) as unknown).toEqual({
        updated: 0,
        failed: [
          { id: "rol_manager", reason: "validation" },
          { id: "rol_missing", reason: "not_found" },
        ],
      })
    })

    it("allows setting a System Role to active", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/roles/bulk", {
        method: "PATCH",
        token: accessToken,
        body: { ids: ["rol_admin"], status: "active" },
      })
      expect(res.status).toBe(200)
      expect((await res.json()) as unknown).toEqual({
        updated: 1,
        failed: [],
      })
    })

    it("rejects a malformed whole request with 400", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      for (const body of [
        {},
        { ids: [] },
        { ids: "rol_manager", status: "active" },
        { ids: [1], status: "active" },
        { ids: ["rol_manager"] },
        { ids: ["rol_manager"], title: "Renamed" },
        { ids: ["rol_manager"], status: "archived" },
        { ids: ["rol_manager"], description: 42 },
      ]) {
        const res = await api("/api/roles/bulk", {
          method: "PATCH",
          token: accessToken,
          body,
        })
        expect([body, res.status]).toEqual([body, 400])
        expect(((await res.json()) as { code: string }).code).toBe(
          "invalid_request"
        )
      }
      expect(roles.all()).toHaveLength(8)
    })
  })

  describe("bulk delete", () => {
    it("deletes every role that is not protected", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/roles/bulk-delete", {
        method: "POST",
        token: accessToken,
        body: { ids: ["rol_developer", "rol_designer"] },
      })
      expect(res.status).toBe(200)
      expect((await res.json()) as unknown).toEqual({
        deleted: 2,
        failed: [],
      })
      expect(roles.all()).toHaveLength(6)
      for (const id of ["rol_developer", "rol_designer"]) {
        const gone = await api(`/api/roles/${id}`, { token: accessToken })
        expect(gone.status).toBe(404)
      }
    })

    it("reports not_found, system_role, and referenced failures per row", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      await users.create({
        id: "usr_holder",
        name: "Role Holder",
        email: "holder@example.com",
        roleIds: ["rol_leader"],
        password: "holderpass",
        createdAt: "2026-01-01T00:00:00.000Z",
      })

      const res = await api("/api/roles/bulk-delete", {
        method: "POST",
        token: accessToken,
        body: {
          // Manager is held by the seeded Bob Multi, so use Developer as the
          // one deletable Role in this batch.
          ids: ["rol_developer", "rol_missing", "rol_admin", "rol_leader"],
        },
      })
      expect(res.status).toBe(200)
      expect((await res.json()) as unknown).toEqual({
        deleted: 1,
        failed: [
          { id: "rol_missing", reason: "not_found" },
          { id: "rol_admin", reason: "system_role" },
          { id: "rol_leader", reason: "referenced" },
        ],
      })
      expect(
        roles.findFirst((query) => query.where({ id: "rol_developer" }))
      ).toBeUndefined()
      expect(
        roles.findFirst((query) => query.where({ id: "rol_leader" }))
      ).toBeDefined()
      expect(
        roles.findFirst((query) => query.where({ id: "rol_admin" }))
      ).toBeDefined()
    })

    it("rejects a malformed whole request with 400", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      for (const body of [
        {},
        { ids: [] },
        { ids: "rol_manager" },
        { ids: [1] },
      ]) {
        const res = await api("/api/roles/bulk-delete", {
          method: "POST",
          token: accessToken,
          body,
        })
        expect([body, res.status]).toEqual([body, 400])
      }
      expect(roles.all()).toHaveLength(8)
    })
  })
})

describe("password", () => {
  it("requires auth (401)", async () => {
    const res = await api("/api/password", {
      method: "PUT",
      body: { currentPassword: "x", newPassword: "y" },
    })
    expect(res.status).toBe(401)
  })

  it("updates the password and reflects it on next login", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/password", {
      method: "PUT",
      token: accessToken,
      body: { currentPassword: "memberpass", newPassword: "newpass" },
    })
    expect(res.status).toBe(204)

    const oldLogin = await api("/api/auth/login", {
      method: "POST",
      body: { email: "member@example.com", password: "memberpass" },
    })
    expect(oldLogin.status).toBe(401)

    const newLogin = await api("/api/auth/login", {
      method: "POST",
      body: { email: "member@example.com", password: "newpass" },
    })
    expect(newLogin.status).toBe(200)
  })

  it("rejects a wrong current password (401)", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/password", {
      method: "PUT",
      token: accessToken,
      body: { currentPassword: "wrong", newPassword: "newpass" },
    })
    expect(res.status).toBe(401)
  })

  it("refuses the current-password check for a User with no password", async () => {
    await createGoogleOnlyUser()
    const accessToken = signToken({
      sub: "usr_google_only",
      roleIds: ["rol_member"],
      type: "access",
    })

    const res = await api("/api/password", {
      method: "PUT",
      token: accessToken,
      body: { currentPassword: "", newPassword: "newpass" },
    })
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toMatchObject({
      code: "invalid_credentials",
    })

    // The rejected change wrote no credential: neither the attempted new
    // password nor an empty password signs in.
    for (const password of ["", "newpass"]) {
      const loginRes = await api("/api/auth/login", {
        method: "POST",
        body: { email: "google@example.com", password },
      })
      expect(loginRes.status).toBe(401)
    }
  })
})

describe("dashboard summary", () => {
  it("requires authentication (401)", async () => {
    const res = await api("/api/dashboard/summary")
    expect(res.status).toBe(401)
  })

  it("returns the zero-filled Task summary for the seeded store", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/dashboard/summary", { token: accessToken })
    expect(res.status).toBe(200)

    const summary = (await res.json()) as {
      totals: {
        total: number
        open: number
        overdue: number
        completionRate: number
      }
      byStatus: Array<{ status: string; count: number }>
      byPriority: Array<{ priority: string; count: number }>
      byAssignee: Array<{ assigneeId: string | null; name: string }>
      generatedAt: string
    }

    expect(summary.totals.total).toBe(tasks.all().length)
    expect(summary.totals.open).toBeLessThanOrEqual(summary.totals.total)
    expect(summary.totals.completionRate).toBeGreaterThanOrEqual(0)
    expect(summary.totals.completionRate).toBeLessThanOrEqual(1)
    expect(summary.byStatus.map((entry) => entry.status)).toEqual([
      "todo",
      "in-progress",
      "done",
      "blocked",
    ])
    expect(summary.byPriority.map((entry) => entry.priority)).toEqual([
      "low",
      "medium",
      "high",
      "unassigned",
    ])
    expect(Number.isNaN(Date.parse(summary.generatedAt))).toBe(false)
  })

  it("reflects a created Task on the next read", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const before = (await (
      await api("/api/dashboard/summary", { token: accessToken })
    ).json()) as {
      totals: { total: number; open: number; overdue: number }
    }

    const created = await api("/api/tasks", {
      method: "POST",
      token: accessToken,
      body: {
        title: "Fresh work",
        status: "todo",
        dueDate: "2020-01-01T00:00:00.000Z",
      },
    })
    expect(created.status).toBe(201)

    const after = (await (
      await api("/api/dashboard/summary", { token: accessToken })
    ).json()) as {
      totals: { total: number; open: number; overdue: number }
    }

    expect(after.totals.total).toBe(before.totals.total + 1)
    expect(after.totals.open).toBe(before.totals.open + 1)
    expect(after.totals.overdue).toBe(before.totals.overdue + 1)
  })
})

interface ImportPlanEntry {
  line: number
  action: "create" | "update" | "invalid"
  id?: string
  reason?: string
}

interface ImportPreviewBody {
  plan: ImportPlanEntry[]
  summary: { create: number; update: number; invalid: number }
}

interface ImportResultEntry {
  line: number
  status: "created" | "updated" | "failed"
  id?: string
  reason?: string
}

interface ImportApplyBody {
  results: ImportResultEntry[]
  summary: { created: number; updated: number; failed: number }
}

describe("task import", () => {
  it("dry-runs a mixed file without writing and returns a plan", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const before = (await (
      await api("/api/tasks", { token: accessToken })
    ).json()) as Array<{ id: string; title: string }>

    const res = await api("/api/tasks/import", {
      method: "POST",
      token: accessToken,
      body: {
        dryRun: true,
        rows: [
          {
            line: 2,
            title: "Imported create",
            status: "todo",
            priority: "high",
          },
          { line: 3, id: "tsk_001", title: "Imported update" },
          { line: 4, id: "tsk_missing", title: "Ghost" },
        ],
      },
    })
    expect(res.status).toBe(200)

    const body = (await res.json()) as ImportPreviewBody
    expect(body.plan).toEqual([
      { line: 2, action: "create" },
      { line: 3, action: "update", id: "tsk_001" },
      { line: 4, action: "invalid", reason: "not_found" },
    ])
    expect(body.summary).toEqual({ create: 1, update: 1, invalid: 1 })

    const after = (await (
      await api("/api/tasks", { token: accessToken })
    ).json()) as Array<{ id: string; title: string }>
    expect(after).toHaveLength(before.length)
    expect(after.find((task) => task.id === "tsk_001")?.title).toBe(
      "Author the OpenAPI contract"
    )
    expect(after.some((task) => task.title === "Imported create")).toBe(false)
  })

  it("applies a mixed file, creating and updating rows and reflecting them in the list", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const res = await api("/api/tasks/import", {
      method: "POST",
      token: accessToken,
      body: {
        dryRun: false,
        rows: [
          {
            line: 2,
            title: "Imported task",
            description: "",
            status: "",
            priority: "low",
            assignee: "",
            dueDate: "",
          },
          {
            line: 3,
            id: "tsk_001",
            title: "Updated title",
            status: "blocked",
          },
        ],
      },
    })
    expect(res.status).toBe(200)

    const body = (await res.json()) as ImportApplyBody
    expect(body.summary).toEqual({ created: 1, updated: 1, failed: 0 })
    expect(body.results[0]).toMatchObject({ line: 2, status: "created" })
    const createdId = body.results[0]?.id
    expect(createdId).toBeTruthy()
    expect(body.results[1]).toEqual({
      line: 3,
      status: "updated",
      id: "tsk_001",
    })

    const list = (await (
      await api("/api/tasks", { token: accessToken })
    ).json()) as Array<{
      id: string
      title: string
      description: string | null
      status: string
      priority: string | null
      assigneeId: string | null
      dueDate: string | null
    }>

    expect(list.find((task) => task.id === createdId)).toMatchObject({
      title: "Imported task",
      description: null,
      status: "todo",
      priority: "low",
      assigneeId: null,
      dueDate: null,
    })
    expect(list.find((task) => task.id === "tsk_001")).toMatchObject({
      title: "Updated title",
      status: "blocked",
    })
  })

  it("reports invalid rows with reasons in both modes", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const rows = [
      { line: 2, id: "tsk_missing", title: "Unknown id" },
      { line: 3, id: "tsk_002", title: "First duplicate" },
      { line: 4, id: "tsk_002", title: "Second duplicate" },
      { line: 5, title: "Bad email", assignee: "nobody@example.com" },
      { line: 6, title: "Bad status", status: "Done" },
      { line: 7, title: "Bad priority", priority: "urgent" },
      { line: 8, title: "Bad due date", dueDate: "2026-06-01" },
      { line: 9, title: "   " },
      { line: 10 },
    ]

    const preview = await api("/api/tasks/import", {
      method: "POST",
      token: accessToken,
      body: { dryRun: true, rows },
    })
    expect(preview.status).toBe(200)
    const plan = (await preview.json()) as ImportPreviewBody
    expect(plan.plan).toEqual([
      { line: 2, action: "invalid", reason: "not_found" },
      { line: 3, action: "invalid", reason: "duplicate_id" },
      { line: 4, action: "invalid", reason: "duplicate_id" },
      { line: 5, action: "invalid", reason: "unknown_assignee" },
      { line: 6, action: "invalid", reason: "invalid_status" },
      { line: 7, action: "invalid", reason: "invalid_priority" },
      { line: 8, action: "invalid", reason: "invalid_due_date" },
      { line: 9, action: "invalid", reason: "invalid_title" },
      { line: 10, action: "invalid", reason: "invalid_title" },
    ])
    expect(plan.summary).toEqual({ create: 0, update: 0, invalid: 9 })

    const apply = await api("/api/tasks/import", {
      method: "POST",
      token: accessToken,
      body: { dryRun: false, rows },
    })
    expect(apply.status).toBe(200)
    const applied = (await apply.json()) as ImportApplyBody
    expect(applied.summary).toEqual({ created: 0, updated: 0, failed: 9 })
    expect(applied.results).toEqual([
      { line: 2, status: "failed", reason: "not_found" },
      { line: 3, status: "failed", reason: "duplicate_id" },
      { line: 4, status: "failed", reason: "duplicate_id" },
      { line: 5, status: "failed", reason: "unknown_assignee" },
      { line: 6, status: "failed", reason: "invalid_status" },
      { line: 7, status: "failed", reason: "invalid_priority" },
      { line: 8, status: "failed", reason: "invalid_due_date" },
      { line: 9, status: "failed", reason: "invalid_title" },
      { line: 10, status: "failed", reason: "invalid_title" },
    ])

    const list = (await (
      await api("/api/tasks", { token: accessToken })
    ).json()) as Array<{ id: string; title: string }>
    expect(list.find((task) => task.id === "tsk_002")?.title).toBe(
      "Build the MSW mock"
    )
  })

  it("takes todo for an empty status on create but rejects it on update", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const created = await api("/api/tasks/import", {
      method: "POST",
      token: accessToken,
      body: {
        dryRun: false,
        rows: [{ line: 2, title: "Create with blank status", status: "" }],
      },
    })
    expect(created.status).toBe(200)
    const createdBody = (await created.json()) as ImportApplyBody
    expect(createdBody.summary).toEqual({ created: 1, updated: 0, failed: 0 })
    const createdId = createdBody.results[0]?.id

    const rejected = await api("/api/tasks/import", {
      method: "POST",
      token: accessToken,
      body: {
        dryRun: false,
        rows: [{ line: 3, id: "tsk_001", status: "" }],
      },
    })
    expect(rejected.status).toBe(200)
    const rejectedBody = (await rejected.json()) as ImportApplyBody
    expect(rejectedBody.summary).toEqual({ created: 0, updated: 0, failed: 1 })
    expect(rejectedBody.results[0]).toEqual({
      line: 3,
      status: "failed",
      reason: "invalid_status",
    })

    const list = (await (
      await api("/api/tasks", { token: accessToken })
    ).json()) as Array<{ id: string; title: string; status: string }>
    expect(list.find((task) => task.id === createdId)?.status).toBe("todo")
    expect(list.find((task) => task.id === "tsk_001")?.status).toBe("done")
  })

  it("clears optional cells on update, leaves omitted columns unchanged, and resolves an assignee email", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const res = await api("/api/tasks/import", {
      method: "POST",
      token: accessToken,
      body: {
        dryRun: false,
        rows: [
          {
            line: 2,
            id: "tsk_001",
            description: "",
            priority: "",
            assignee: "member@example.com",
            dueDate: "2026-07-01T08:00:00+02:00",
          },
        ],
      },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as ImportApplyBody
    expect(body.summary).toEqual({ created: 0, updated: 1, failed: 0 })
    expect(body.results[0]).toEqual({
      line: 2,
      status: "updated",
      id: "tsk_001",
    })

    const list = (await (
      await api("/api/tasks", { token: accessToken })
    ).json()) as Array<{
      id: string
      title: string
      description: string | null
      status: string
      priority: string | null
      assigneeId: string | null
      dueDate: string | null
    }>
    expect(list.find((task) => task.id === "tsk_001")).toMatchObject({
      title: "Author the OpenAPI contract",
      status: "done",
      description: null,
      priority: null,
      assigneeId: "usr_member",
      dueDate: "2026-07-01T06:00:00.000Z",
    })

    const cleared = await api("/api/tasks/import", {
      method: "POST",
      token: accessToken,
      body: {
        dryRun: false,
        rows: [{ line: 2, id: "tsk_001", dueDate: "", assignee: "" }],
      },
    })
    expect(cleared.status).toBe(200)
    expect(((await cleared.json()) as ImportApplyBody).summary).toEqual({
      created: 0,
      updated: 1,
      failed: 0,
    })

    const afterClear = (await (
      await api("/api/tasks", { token: accessToken })
    ).json()) as Array<{
      id: string
      dueDate: string | null
      assigneeId: string | null
    }>
    expect(afterClear.find((task) => task.id === "tsk_001")).toMatchObject({
      dueDate: null,
      assigneeId: null,
    })
  })

  it("requires authentication (401) and now allows members (200) under Tasks edit", async () => {
    const anonymous = await api("/api/tasks/import", {
      method: "POST",
      body: { dryRun: true, rows: [] },
    })
    expect(anonymous.status).toBe(401)

    const { accessToken } = await login("member@example.com", "memberpass")
    const member = await api("/api/tasks/import", {
      method: "POST",
      token: accessToken,
      body: { dryRun: true, rows: [{ line: 2, title: "Now allowed" }] },
    })
    expect(member.status).toBe(200)
    const plan = (await member.json()) as { plan: Array<{ line: number; action: string }> }
    expect(plan.plan).toEqual([{ line: 2, action: "create" }])
  })

  it("rejects an import over 5,000 rows or 5 MB with 400", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const rows = Array.from({ length: 5001 }, (_, index) => ({
      line: index + 2,
      title: `Row ${index}`,
    }))
    const tooManyRows = await api("/api/tasks/import", {
      method: "POST",
      token: accessToken,
      body: { dryRun: true, rows },
    })
    expect(tooManyRows.status).toBe(400)

    const tooLarge = await api("/api/tasks/import", {
      method: "POST",
      token: accessToken,
      body: {
        dryRun: true,
        rows: [
          {
            line: 2,
            title: "Huge",
            description: "x".repeat(5 * 1024 * 1024),
          },
        ],
      },
    })
    expect(tooLarge.status).toBe(400)
  })

  it("publishes batched created and updated Live events only on apply", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const events: TaskLiveEvent[] = []
    const unsubscribe = subscribeToTaskLiveEvents((event) => events.push(event))

    try {
      const body = {
        rows: [
          { line: 2, title: "Live create" },
          { line: 3, id: "tsk_001", title: "Live update" },
        ],
      }

      const preview = await api("/api/tasks/import", {
        method: "POST",
        token: accessToken,
        body: { ...body, dryRun: true },
      })
      expect(preview.status).toBe(200)
      expect(events).toHaveLength(0)

      const apply = await api("/api/tasks/import", {
        method: "POST",
        token: accessToken,
        body: { ...body, dryRun: false },
      })
      expect(apply.status).toBe(200)

      expect(events).toHaveLength(2)
      const created = events.find((event) => event.type === "created")
      const updated = events.find((event) => event.type === "updated")
      expect(created?.channel).toBe("resources/tasks")
      expect(created?.payload.ids).toHaveLength(1)
      expect(updated?.payload.ids).toEqual(["tsk_001"])
    } finally {
      unsubscribe()
    }
  })
})

describe("current user profile", () => {
  it("returns the authenticated caller without exposing a password", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const res = await api("/api/users/me", { token: accessToken })
    expect(res.status).toBe(200)

    const profile = (await res.json()) as Record<string, unknown> & {
      roles: Array<{ id: string; title: string; status: string }>
    }
    expect(profile).toMatchObject({
      id: "usr_member",
      name: "Alice Member",
      email: "member@example.com",
      roles: [{ id: "rol_member", title: "Member", status: "active" }],
    })
    expect(profile).not.toHaveProperty("roleId")
    expect(profile).not.toHaveProperty("role")
    expect(profile).not.toHaveProperty("password")
    expect(profile.hasPassword).toBe(true)
    expect(JSON.stringify(profile)).not.toContain("memberpass")

    // The response satisfies the contract's required audit fields.
    expect(typeof profile.updatedAt).toBe("string")
    expect(new Date(profile.updatedAt as string).toISOString()).toBe(
      profile.updatedAt
    )
    expect(profile.createdBy).toBeNull()
    expect(profile.updatedBy).toBeNull()
  })

  it("resolves the caller from the bearer token", async () => {
    const member = await login("member@example.com", "memberpass")
    const admin = await login("admin@example.com", "adminpass")

    const memberRes = await api("/api/users/me", {
      token: member.accessToken,
    })
    const adminRes = await api("/api/users/me", { token: admin.accessToken })

    expect(memberRes.status).toBe(200)
    expect(adminRes.status).toBe(200)
    const memberProfile = (await memberRes.json()) as { id: string }
    const adminProfile = (await adminRes.json()) as { id: string }
    expect(memberProfile.id).toBe("usr_member")
    expect(adminProfile.id).toBe("usr_admin")
  })

  it("rejects a missing token with 401", async () => {
    const res = await api("/api/users/me")
    expect(res.status).toBe(401)
    expect(await res.text()).not.toContain("memberpass")
  })

  it("rejects an invalid token with 401", async () => {
    const res = await api("/api/users/me", { token: "not-a-valid-token" })
    expect(res.status).toBe(401)
    expect(await res.text()).not.toContain("memberpass")
  })

  it("updates the caller's name, trimming it, and the read reflects it", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const before = (await (
      await api("/api/users/me", { token: accessToken })
    ).json()) as { updatedAt: string }

    const res = await api("/api/users/me", {
      method: "PATCH",
      token: accessToken,
      body: { name: "  Mia Updated  " },
    })
    expect(res.status).toBe(200)

    const updated = (await res.json()) as {
      name: string
      updatedAt: string
      createdBy: string | null
      updatedBy: string | null
    }
    expect(updated.name).toBe("Mia Updated")
    expect(JSON.stringify(updated)).not.toContain("memberpass")

    // The write records the caller as the last updater and refreshes updatedAt.
    expect(updated.updatedBy).toBe("usr_member")
    expect(updated.createdBy).toBeNull()
    expect(typeof updated.updatedAt).toBe("string")
    expect(new Date(updated.updatedAt).toISOString()).toBe(updated.updatedAt)
    expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(
      Date.parse(before.updatedAt)
    )

    const read = await api("/api/users/me", { token: accessToken })
    expect(read.status).toBe(200)
    expect(((await read.json()) as { name: string }).name).toBe("Mia Updated")
  })

  it("rejects empty, whitespace-only and over-length names with 400", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    for (const name of ["", "   ", "a".repeat(101)]) {
      const res = await api("/api/users/me", {
        method: "PATCH",
        token: accessToken,
        body: { name },
      })
      expect(res.status, `name=${JSON.stringify(name)}`).toBe(400)
      expect(await res.text()).not.toContain("memberpass")
    }
  })

  it("rejects a non-string name with 400", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const res = await api("/api/users/me", {
      method: "PATCH",
      token: accessToken,
      body: { name: 42 },
    })
    expect(res.status).toBe(400)
  })

  it("rejects a missing or invalid token with 401", async () => {
    const missing = await api("/api/users/me", {
      method: "PATCH",
      body: { name: "No Session" },
    })
    const invalid = await api("/api/users/me", {
      method: "PATCH",
      token: "not-a-valid-token",
      body: { name: "Bad Token" },
    })

    expect(missing.status).toBe(401)
    expect(invalid.status).toBe(401)
    expect(await missing.text()).not.toContain("memberpass")
    expect(await invalid.text()).not.toContain("memberpass")
  })

  it("keeps the account usable after a name change", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/users/me", {
      method: "PATCH",
      token: accessToken,
      body: { name: "Renamed Member" },
    })
    expect(res.status).toBe(200)

    const relogin = await api("/api/auth/login", {
      method: "POST",
      body: { email: "member@example.com", password: "memberpass" },
    })
    expect(relogin.status).toBe(200)
    const body = (await relogin.json()) as {
      user: { name: string }
      accessToken: string
    }
    expect(body.user.name).toBe("Renamed Member")
    expect(JSON.stringify(body)).not.toContain("memberpass")
  })
})

interface PageSubjectShape {
  type: string
  id: string
  name: string
  status?: string
}

interface PageDefinitionShape {
  id: string
  system: boolean
  status: string
  title: { en: string; vi?: string }
  description: { en?: string; vi?: string } | null
  icon: string
  section: string | null
  order: number
  isHome: boolean
}

interface PageSummaryShape extends PageDefinitionShape {
  access: { view: boolean; edit: boolean; administer: boolean }
  settings: null | (PageDefinitionShape & {
    accessMode: string
    admins: PageSubjectShape[]
    permissions: Array<PageSubjectShape & { level: string }>
  })
}

const SEEDED_ADMIN = [{ type: "role", id: "rol_admin" }]

function homeSummary(
  id: string,
  overrides: Partial<{
    view: boolean
    isHome: boolean
    status: "draft" | "published"
    section: "manage" | "preferences" | null
    order: number
  }> = {}
) {
  return {
    id,
    access: { view: overrides.view ?? true },
    isHome: overrides.isHome ?? false,
    status: overrides.status ?? ("published" as const),
    section:
      overrides.section === undefined ? ("manage" as const) : overrides.section,
    order: overrides.order ?? 0,
  }
}

describe("resolveHomePageId", () => {
  it("resolves the isHome Page first, regardless of list order", () => {
    expect(
      resolveHomePageId([
        homeSummary("tasks", { order: 1 }),
        homeSummary("dashboard", { order: 0, isHome: true }),
      ])
    ).toBe("dashboard")
  })

  it("falls back to published, viewable Pages in order then slug", () => {
    expect(
      resolveHomePageId([
        homeSummary("settings", { order: 4 }),
        homeSummary("users", { order: 2 }),
        homeSummary("tasks", { order: 1, view: false }),
        homeSummary("home-draft", { order: 0, isHome: true, status: "draft" }),
        homeSummary("roles", { order: 2 }),
      ])
    ).toBe("roles")
    expect(
      resolveHomePageId([
        homeSummary("users", { order: 2 }),
        homeSummary("roles", { order: 2 }),
      ])
    ).toBe("roles")
  })

  it("returns null when no Page is viewable", () => {
    expect(
      resolveHomePageId([homeSummary("dashboard", { view: false, isHome: true })])
    ).toBeNull()
  })

  it("keeps a section-less Home Page but never falls back to a section-less Page", () => {
    expect(
      resolveHomePageId([
        homeSummary("dashboard", { section: null, isHome: true }),
        homeSummary("hidden-tool", { section: null, order: 0 }),
        homeSummary("tasks", { order: 9 }),
      ])
    ).toBe("dashboard")

    // Dashboard is not viewable, so home must skip the section-less Page even
    // though it sorts first by order.
    expect(
      resolveHomePageId([
        homeSummary("dashboard", {
          section: null,
          isHome: true,
          view: false,
        }),
        homeSummary("hidden-tool", { section: null, order: 0 }),
        homeSummary("tasks", { order: 9 }),
      ])
    ).toBe("tasks")
  })

  it("orders the fallback by sidebar section before order then slug", () => {
    expect(
      resolveHomePageId([
        homeSummary("dashboard", { section: null, isHome: true, view: false }),
        homeSummary("settings", { section: "preferences", order: 0 }),
        homeSummary("tasks", { section: "manage", order: 5 }),
        homeSummary("roles", { section: "manage", order: 5 }),
      ])
    ).toBe("roles")
  })
})

/**
 * Creates a Page definition directly in the in-memory collection. Pages seeded
 * through `/pages` creation arrive in a later ticket, so the visibility rules
 * are exercised here with the same definition shape the API reads.
 */
async function createPageDefinition(
  overrides: Partial<{
    id: string
    status: "draft" | "published"
    order: number
    admins: Array<{ type: "user" | "role"; id: string }>
    permissions: Array<{
      type: "user" | "role"
      id: string
      level: "view" | "edit"
    }>
  }> & { id: string }
) {
  const now = "2026-01-02T00:00:00.000Z"
  return pages.create({
    id: overrides.id,
    system: false,
    status: overrides.status ?? "draft",
    title: { en: overrides.id },
    description: { en: `${overrides.id} description` },
    icon: "file-text" as const,
    section: null,
    order: overrides.order ?? 50,
    isHome: false,
    accessMode: "private" as const,
    admins: overrides.admins ?? [{ type: "role" as const, id: "rol_admin" }],
    permissions: overrides.permissions ?? [],
    createdAt: now,
    updatedAt: now,
    createdBy: null,
    updatedBy: null,
  })
}

describe("pages", () => {
  it("seeds all five pages idempotently with the specified access matrix", async () => {
    expect(pages.all()).toHaveLength(5)
    const byId = new Map(pages.all().map((page) => [page.id, page]))
    expect(byId.get("dashboard")).toMatchObject({
      system: false,
      status: "published",
      title: { en: "Dashboard", vi: "Bảng điều khiển" },
      icon: "layout-dashboard",
      section: null,
      order: 0,
      isHome: true,
      accessMode: "public",
      admins: SEEDED_ADMIN,
      permissions: [],
    })
    expect(byId.get("tasks")).toMatchObject({
      system: false,
      status: "published",
      title: { en: "Tasks", vi: "Công việc" },
      icon: "clipboard-list",
      section: "manage",
      order: 1,
      isHome: false,
      accessMode: "public",
      admins: SEEDED_ADMIN,
      permissions: [],
    })
    expect(byId.get("settings")).toMatchObject({
      system: true,
      status: "published",
      title: { en: "Settings", vi: "Cài đặt" },
      icon: "settings",
      section: "preferences",
      order: 4,
      isHome: false,
      accessMode: "public",
      admins: SEEDED_ADMIN,
      permissions: [],
    })
    expect(byId.get("users")).toMatchObject({
      system: true,
      status: "published",
      title: { en: "Users", vi: "Người dùng" },
      icon: "users",
      section: "manage",
      order: 2,
      isHome: false,
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [{ type: "role", id: "rol_member", level: "view" }],
    })
    expect(byId.get("roles")).toMatchObject({
      system: true,
      status: "published",
      title: { en: "Roles", vi: "Vai trò" },
      icon: "shield",
      section: "manage",
      order: 3,
      isHome: false,
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [{ type: "role", id: "rol_member", level: "view" }],
    })

    // Every seed carries a short English description and exactly one home Page.
    for (const page of pages.all()) {
      expect(page.description?.en).toEqual(expect.any(String))
    }
    expect(pages.all().filter((page) => page.isHome)).toHaveLength(1)

    // Idempotent: a second run adds nothing and never overwrites.
    await ensureSeedPages()
    expect(pages.all()).toHaveLength(5)
  })

  it("lists pages with effective access and administered settings only", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const adminRes = await api("/api/pages", { token: admin.accessToken })
    expect(adminRes.status).toBe(200)
    const adminList = (await adminRes.json()) as PageSummaryShape[]
    expect(adminList.map((page) => page.id)).toEqual([
      "dashboard",
      "tasks",
      "users",
      "roles",
      "settings",
    ])
    for (const page of adminList) {
      expect(page.access).toEqual({ view: true, edit: true, administer: true })
      expect(page.settings).not.toBeNull()
    }
    // The definition fields are flat on every summary, and repeated in the
    // settings projection for a Page the caller administers.
    const dashboard = adminList.find((page) => page.id === "dashboard")
    expect(dashboard).toMatchObject({
      system: false,
      status: "published",
      title: { en: "Dashboard", vi: "Bảng điều khiển" },
      description: { en: expect.any(String) },
      icon: "layout-dashboard",
      section: null,
      order: 0,
      isHome: true,
    })
    expect(dashboard?.settings).toMatchObject({
      id: "dashboard",
      system: false,
      status: "published",
      title: { en: "Dashboard", vi: "Bảng điều khiển" },
      icon: "layout-dashboard",
      section: null,
      order: 0,
      isHome: true,
    })
    expect(adminList.find((page) => page.id === "users")).toMatchObject({
      system: true,
      icon: "users",
      section: "manage",
      order: 2,
    })
    expect(adminList.find((page) => page.id === "tasks")?.settings?.admins).toEqual(
      [{ type: "role", id: "rol_admin", name: "Administrator", status: "active" }]
    )
    expect(
      adminList.find((page) => page.id === "users")?.settings?.permissions
    ).toContainEqual({
      type: "role",
      id: "rol_member",
      name: "Member",
      status: "active",
      level: "view",
    })

    const member = await login("member@example.com", "memberpass")
    const memberRes = await api("/api/pages", { token: member.accessToken })
    expect(memberRes.status).toBe(200)
    const memberList = (await memberRes.json()) as PageSummaryShape[]
    expect(memberList.find((page) => page.id === "tasks")?.access).toEqual({
      view: true,
      edit: true,
      administer: false,
    })
    expect(memberList.find((page) => page.id === "users")?.access).toEqual({
      view: true,
      edit: false,
      administer: false,
    })
    expect(memberList.find((page) => page.id === "roles")?.access).toEqual({
      view: true,
      edit: false,
      administer: false,
    })
    expect(memberList.find((page) => page.id === "settings")?.access).toEqual({
      view: true,
      edit: true,
      administer: false,
    })
    for (const page of memberList) {
      expect(page.settings).toBeNull()
    }
    // Navigation reads the flat fields even when settings are withheld.
    expect(memberList.find((page) => page.id === "settings")).toMatchObject({
      title: { en: "Settings", vi: "Cài đặt" },
      icon: "settings",
      section: "preferences",
      order: 4,
    })
  })

  it("lists published Pages to a regular User and no drafts", async () => {
    await createPageDefinition({
      id: "custom-report",
      status: "published",
      order: 7,
    })
    await createPageDefinition({ id: "secret-draft", status: "draft", order: 8 })

    const bob = await login("bob@example.com", "bobpass")
    const res = await api("/api/pages", { token: bob.accessToken })
    expect(res.status).toBe(200)
    const list = (await res.json()) as PageSummaryShape[]

    // Every published Page, including a Page outside the seeded five, arrives
    // for navigation; a draft the caller does not administer does not.
    expect(list.map((page) => page.id)).toEqual([
      "dashboard",
      "tasks",
      "users",
      "roles",
      "settings",
      "custom-report",
    ])
    expect(list.some((page) => page.id === "secret-draft")).toBe(false)
    for (const page of list) {
      expect(page.settings).toBeNull()
    }
  })

  it("adds only the drafts a Page admin administers to the published set", async () => {
    const member = await login("member@example.com", "memberpass")
    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    expect(tasksPage).toBeTruthy()
    if (!tasksPage) throw new Error("tasks page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.admins = [
          { type: "role", id: "rol_admin" },
          { type: "user", id: "usr_member" },
        ]
      },
      strict: true,
    })

    await createPageDefinition({
      id: "member-draft",
      status: "draft",
      order: 6,
      admins: [{ type: "user", id: "usr_member" }],
    })
    await createPageDefinition({
      id: "other-draft",
      status: "draft",
      order: 5,
      admins: [{ type: "role", id: "rol_admin" }],
    })

    const res = await api("/api/pages", { token: member.accessToken })
    expect(res.status).toBe(200)
    const list = (await res.json()) as PageSummaryShape[]

    expect(list.map((page) => page.id)).toEqual([
      "dashboard",
      "tasks",
      "users",
      "roles",
      "settings",
      "member-draft",
    ])
    expect(list.some((page) => page.id === "other-draft")).toBe(false)

    // Administered Pages carry settings; merely published Pages do not.
    const tasks = list.find((page) => page.id === "tasks")
    expect(tasks?.access).toEqual({
      view: true,
      edit: true,
      administer: true,
    })
    expect(tasks?.settings).not.toBeNull()
    expect(tasks?.settings?.admins).toContainEqual({
      type: "user",
      id: "usr_member",
      name: "Alice Member",
    })

    const memberDraft = list.find((page) => page.id === "member-draft")
    expect(memberDraft?.access).toEqual({
      view: true,
      edit: true,
      administer: true,
    })
    expect(memberDraft?.settings).not.toBeNull()
    expect(memberDraft?.settings).toMatchObject({
      id: "member-draft",
      status: "draft",
      admins: [{ type: "user", id: "usr_member" }],
    })
    expect(list.find((page) => page.id === "dashboard")?.settings).toBeNull()
  })

  it("lists every Page including drafts to an Administrator in navigation order", async () => {
    await createPageDefinition({
      id: "member-draft",
      status: "draft",
      order: 6,
      admins: [{ type: "user", id: "usr_member" }],
    })
    await createPageDefinition({
      id: "other-draft",
      status: "draft",
      order: 5,
      admins: [{ type: "role", id: "rol_admin" }],
    })

    const admin = await login("admin@example.com", "adminpass")
    const res = await api("/api/pages", { token: admin.accessToken })
    expect(res.status).toBe(200)
    const list = (await res.json()) as PageSummaryShape[]

    expect(list.map((page) => page.id)).toEqual([
      "dashboard",
      "tasks",
      "users",
      "roles",
      "settings",
      "other-draft",
      "member-draft",
    ])
    for (const page of list) {
      expect(page.access).toEqual({ view: true, edit: true, administer: true })
      expect(page.settings).not.toBeNull()
    }

    // A draft's access reports administer/edit for the Administrator who sees
    // it, not merely view.
    const otherDraft = list.find((page) => page.id === "other-draft")
    expect(otherDraft?.access).toEqual({
      view: true,
      edit: true,
      administer: true,
    })
  })

  it("requires authentication for the page list", async () => {
    expect((await api("/api/pages")).status).toBe(401)
  })

  it("returns one page's settings to an administrator but not a member", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const adminRes = await api("/api/pages/tasks", { token: admin.accessToken })
    expect(adminRes.status).toBe(200)
    const page = (await adminRes.json()) as {
      id: string
      accessMode: string
      subjectOptions: { roles: Array<{ id: string }> }
    }
    expect(page).toMatchObject({ id: "tasks", accessMode: "public" })
    // The Administrator System Role is never a selectable subject.
    expect(page.subjectOptions.roles).not.toContainEqual(
      expect.objectContaining({ id: "rol_admin" })
    )

    const member = await login("member@example.com", "memberpass")
    expect(
      (await api("/api/pages/tasks", { token: member.accessToken })).status
    ).toBe(403)
    expect(
      (await api("/api/pages/unknown", { token: admin.accessToken })).status
    ).toBe(404)
    expect((await api("/api/pages/tasks")).status).toBe(401)
  })

  it("replaces settings as an administrator and returns the projection", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")
    const body = {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [{ type: "role", id: "rol_member", level: "view" }],
    }

    expect(
      (await api("/api/pages/tasks", { method: "PUT", token: member.accessToken, body }))
        .status
    ).toBe(403)
    expect(
      (await api("/api/pages/tasks", { method: "PUT", body })).status
    ).toBe(401)
    expect(
      (await api("/api/pages/unknown", { method: "PUT", token: admin.accessToken, body }))
        .status
    ).toBe(404)

    const res = await api("/api/pages/tasks", {
      method: "PUT",
      token: admin.accessToken,
      body,
    })
    expect(res.status).toBe(200)
    const updated = (await res.json()) as {
      id: string
      accessMode: string
      permissions: Array<{ type: string; id: string; level: string }>
    }
    expect(updated).toMatchObject({ id: "tasks", accessMode: "private" })
    expect(updated.permissions).toContainEqual(
      expect.objectContaining({ type: "role", id: "rol_member", level: "view" })
    )
    expect(
      pages.findFirst((query) => query.where({ id: "tasks" }))?.accessMode
    ).toBe("private")
  })

  it("validates replacements and leaves the stored record untouched on failure", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const cases: Array<[unknown, number, string]> = [
      [
        { accessMode: "private", admins: [], permissions: [] },
        409,
        "last_page_admin",
      ],
      [
        {
          accessMode: "private",
          admins: SEEDED_ADMIN,
          permissions: [{ type: "user", id: "nope", level: "view" }],
        },
        422,
        "invalid_page_settings",
      ],
      [
        {
          accessMode: "private",
          admins: [
            { type: "role", id: "rol_member" },
            { type: "role", id: "rol_member" },
          ],
          permissions: [],
        },
        422,
        "invalid_page_settings",
      ],
      [
        {
          accessMode: "private",
          admins: [{ type: "role", id: "rol_member" }],
          permissions: [{ type: "role", id: "rol_member", level: "view" }],
        },
        422,
        "invalid_page_settings",
      ],
      [
        { accessMode: "private", admins: [{ type: "role", id: "rol_writer" }], permissions: [] },
        422,
        "invalid_page_settings",
      ],
      [
        {
          accessMode: "private",
          admins: SEEDED_ADMIN,
          permissions: [{ type: "role", id: "rol_admin", level: "view" }],
        },
        422,
        "invalid_page_settings",
      ],
      [
        {
          accessMode: "private",
          admins: [{ type: "user", id: "usr_admin" }],
          permissions: [],
        },
        422,
        "invalid_page_settings",
      ],
      [
        { accessMode: "secret", admins: SEEDED_ADMIN, permissions: [] },
        422,
        "invalid_page_settings",
      ],
      [
        {
          accessMode: "private",
          admins: SEEDED_ADMIN,
          permissions: [{ type: "role", id: "rol_member", level: "admin" }],
        },
        422,
        "invalid_page_settings",
      ],
    ]

    for (const [body, status, code] of cases) {
      const res = await api("/api/pages/tasks", {
        method: "PUT",
        token: admin.accessToken,
        body,
      })
      expect(res.status).toBe(status)
      expect(((await res.json()) as { code: string }).code).toBe(code)
      expect(
        pages.findFirst((query) => query.where({ id: "tasks" }))
      ).toMatchObject({ accessMode: "public", permissions: [] })
    }
  })

  it("lets a non-Administrator Page admin read and replace their Page, not others", async () => {
    const member = await login("member@example.com", "memberpass")
    const bob = await login("bob@example.com", "bobpass")
    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    expect(tasksPage).toBeTruthy()
    if (!tasksPage) throw new Error("tasks page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.admins = [
          { type: "role", id: "rol_admin" },
          { type: "user", id: "usr_member" },
        ]
      },
      strict: true,
    })

    // The Page admin reads their Page and is forbidden on another Page.
    expect(
      (await api("/api/pages/tasks", { token: member.accessToken })).status
    ).toBe(200)
    expect(
      (await api("/api/pages/users", { token: member.accessToken })).status
    ).toBe(403)

    // The Page admin replaces settings, transferring responsibility to Bob in
    // the same atomic save (Bob is added and the member removed).
    const res = await api("/api/pages/tasks", {
      method: "PUT",
      token: member.accessToken,
      body: {
        accessMode: "private",
        admins: [
          { type: "role", id: "rol_admin" },
          { type: "user", id: "usr_bob" },
        ],
        permissions: [],
      },
    })
    expect(res.status).toBe(200)
    const updated = (await res.json()) as { admins: Array<{ id: string }> }
    expect(updated.admins.map((admin) => admin.id)).toEqual([
      "rol_admin",
      "usr_bob",
    ])

    // The member lost administration; Bob gained it.
    expect(
      (await api("/api/pages/tasks", { token: member.accessToken })).status
    ).toBe(403)
    expect(
      (await api("/api/pages/tasks", { token: bob.accessToken })).status
    ).toBe(200)
  })

  it("gives a non-Administrator Page admin settings only for administered Pages", async () => {
    const member = await login("member@example.com", "memberpass")
    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    expect(tasksPage).toBeTruthy()
    if (!tasksPage) throw new Error("tasks page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.admins = [
          { type: "role", id: "rol_admin" },
          { type: "user", id: "usr_member" },
        ]
      },
      strict: true,
    })

    const listRes = await api("/api/pages", { token: member.accessToken })
    expect(listRes.status).toBe(200)
    const list = (await listRes.json()) as PageSummaryShape[]
    for (const page of list) {
      if (page.id === "tasks") {
        expect(page.access.administer).toBe(true)
        expect(page.settings).not.toBeNull()
      } else {
        expect(page.access.administer).toBe(false)
        expect(page.settings).toBeNull()
      }
    }

    expect(
      (await api("/api/pages/tasks", { token: member.accessToken })).status
    ).toBe(200)
    expect(
      (await api("/api/pages/users", { token: member.accessToken })).status
    ).toBe(403)
  })

  it("lets a sole Page admin transfer responsibility and locks the Administrator Role", async () => {
    const member = await login("member@example.com", "memberpass")
    const bob = await login("bob@example.com", "bobpass")
    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    expect(tasksPage).toBeTruthy()
    if (!tasksPage) throw new Error("tasks page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.admins = [{ type: "user", id: "usr_member" }]
      },
      strict: true,
    })

    // Adding a replacement before removing the last admin works in one save.
    const transfer = await api("/api/pages/tasks", {
      method: "PUT",
      token: member.accessToken,
      body: {
        accessMode: "private",
        admins: [{ type: "user", id: "usr_bob" }],
        permissions: [],
      },
    })
    expect(transfer.status).toBe(200)
    // The Administrator Role is always stored, even when omitted from the body.
    const transferred = (await transfer.json()) as {
      admins: Array<{ type: string; id: string }>
    }
    expect(transferred.admins).toEqual([
      { type: "role", id: "rol_admin", name: "Administrator", status: "active" },
      { type: "user", id: "usr_bob", name: expect.any(String) },
    ])
    expect(
      (await api("/api/pages/tasks", { token: bob.accessToken })).status
    ).toBe(200)
    expect(
      (await api("/api/pages/tasks", { token: member.accessToken })).status
    ).toBe(403)

    // A save that omits the locked Administrator Role still stores it.
    expect(
      pages.findFirst((query) => query.where({ id: "tasks" }))?.admins
    ).toEqual([
      { type: "role", id: "rol_admin" },
      { type: "user", id: "usr_bob" },
    ])

    // A save that leaves zero Page admins is rejected and leaves the record.
    const empty = await api("/api/pages/tasks", {
      method: "PUT",
      token: bob.accessToken,
      body: { accessMode: "private", admins: [], permissions: [] },
    })
    expect(empty.status).toBe(409)
    expect(((await empty.json()) as { code: string }).code).toBe(
      "last_page_admin"
    )
    expect(pages.findFirst((query) => query.where({ id: "tasks" }))?.admins).toEqual(
      [
        { type: "role", id: "rol_admin" },
        { type: "user", id: "usr_bob" },
      ]
    )
  })

  it("suspends and restores Role-granted Page admin and permission power", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const bob = await login("bob@example.com", "bobpass")

    // `rol_manager` is active when assigned: Page admin on Tasks, edit
    // permission on Users.
    expect(
      (
        await api("/api/pages/tasks", {
          method: "PUT",
          token: admin.accessToken,
          body: {
            accessMode: "private",
            admins: [
              { type: "role", id: "rol_admin" },
              { type: "role", id: "rol_manager" },
            ],
            permissions: [],
          },
        })
      ).status
    ).toBe(200)
    expect(
      (
        await api("/api/pages/users", {
          method: "PUT",
          token: admin.accessToken,
          body: {
            accessMode: "private",
            admins: [{ type: "role", id: "rol_admin" }],
            permissions: [{ type: "role", id: "rol_manager", level: "edit" }],
          },
        })
      ).status
    ).toBe(200)

    const listBefore = (await (
      await api("/api/pages", { token: bob.accessToken })
    ).json()) as PageSummaryShape[]
    expect(listBefore.find((page) => page.id === "tasks")?.access.administer).toBe(
      true
    )
    expect(listBefore.find((page) => page.id === "users")?.access).toEqual({
      view: true,
      edit: true,
      administer: false,
    })
    expect(
      (await api("/api/pages/tasks", { token: bob.accessToken })).status
    ).toBe(200)

    // Deactivating the Role suspends both powers.
    expect(
      (
        await api("/api/roles/rol_manager", {
          method: "PATCH",
          token: admin.accessToken,
          body: { status: "inactive" },
        })
      ).status
    ).toBe(200)

    const listDuring = (await (
      await api("/api/pages", { token: bob.accessToken })
    ).json()) as PageSummaryShape[]
    expect(listDuring.find((page) => page.id === "tasks")?.access).toEqual({
      view: false,
      edit: false,
      administer: false,
    })
    expect(listDuring.find((page) => page.id === "users")?.access).toEqual({
      view: false,
      edit: false,
      administer: false,
    })
    expect(
      (await api("/api/pages/tasks", { token: bob.accessToken })).status
    ).toBe(403)

    // Reactivating restores the power without reassignment.
    expect(
      (
        await api("/api/roles/rol_manager", {
          method: "PATCH",
          token: admin.accessToken,
          body: { status: "active" },
        })
      ).status
    ).toBe(200)

    const listAfter = (await (
      await api("/api/pages", { token: bob.accessToken })
    ).json()) as PageSummaryShape[]
    expect(listAfter.find((page) => page.id === "tasks")?.access.administer).toBe(
      true
    )
    expect(listAfter.find((page) => page.id === "users")?.access.edit).toBe(true)
  })

  it("cascades User deletion across Pages", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    const usersPage = pages.findFirst((query) => query.where({ id: "users" }))
    expect(tasksPage && usersPage).toBeTruthy()
    if (!tasksPage || !usersPage) throw new Error("page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.admins = [
          ...draft.admins,
          { type: "user", id: "usr_bob" },
        ]
      },
      strict: true,
    })
    await pages.update(usersPage, {
      data(draft) {
        draft.permissions = [
          ...draft.permissions,
          { type: "user", id: "usr_bob", level: "view" },
        ]
      },
      strict: true,
    })

    expect(
      (await api("/api/users/usr_bob", { method: "DELETE", token: admin.accessToken }))
        .status
    ).toBe(204)
    expect(
      users.findFirst((query) => query.where({ id: "usr_bob" }))
    ).toBeUndefined()
    expect(
      pages.findFirst((query) => query.where({ id: "tasks" }))?.admins
    ).not.toContainEqual({ type: "user", id: "usr_bob" })
    expect(
      pages.findFirst((query) => query.where({ id: "users" }))?.permissions
    ).not.toContainEqual(
      expect.objectContaining({ type: "user", id: "usr_bob" })
    )
  })

  it("blocks deleting a User who is the sole Page admin, naming the Pages", async () => {
    const admin = await login("admin@example.com", "adminpass")
    await users.create({
      id: "usr_sole",
      name: "Sole Admin",
      email: "sole@example.com",
      roleIds: ["rol_member"],
      password: "solepass",
      createdAt: "2026-01-01T00:00:00.000Z",
    })
    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    expect(tasksPage).toBeTruthy()
    if (!tasksPage) throw new Error("tasks page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.admins = [{ type: "user", id: "usr_sole" }]
      },
      strict: true,
    })

    const res = await api("/api/users/usr_sole", {
      method: "DELETE",
      token: admin.accessToken,
    })
    expect(res.status).toBe(409)
    const body = (await res.json()) as { code: string; message: string }
    expect(body.code).toBe("last_page_admin")
    expect(body.message).toContain("tasks")
    expect(users.findFirst((query) => query.where({ id: "usr_sole" }))).toBeTruthy()
  })

  it("cascades an unheld Role deletion across Pages", async () => {
    const admin = await login("admin@example.com", "adminpass")
    await roles.create({
      id: "rol_cascade",
      title: "Cascade",
      description: null,
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    expect(tasksPage).toBeTruthy()
    if (!tasksPage) throw new Error("tasks page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.admins = [...draft.admins, { type: "role", id: "rol_cascade" }]
      },
      strict: true,
    })

    expect(
      (await api("/api/roles/rol_cascade", { method: "DELETE", token: admin.accessToken }))
        .status
    ).toBe(204)
    expect(
      roles.findFirst((query) => query.where({ id: "rol_cascade" }))
    ).toBeUndefined()
    expect(
      pages.findFirst((query) => query.where({ id: "tasks" }))?.admins
    ).not.toContainEqual({ type: "role", id: "rol_cascade" })
  })

  it("blocks deleting an unheld Role that is the sole Page admin, naming the Pages", async () => {
    const admin = await login("admin@example.com", "adminpass")
    await roles.create({
      id: "rol_sole",
      title: "Sole Role",
      description: null,
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    expect(tasksPage).toBeTruthy()
    if (!tasksPage) throw new Error("tasks page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.admins = [{ type: "role", id: "rol_sole" }]
      },
      strict: true,
    })

    const res = await api("/api/roles/rol_sole", {
      method: "DELETE",
      token: admin.accessToken,
    })
    expect(res.status).toBe(409)
    const body = (await res.json()) as { code: string; message: string }
    expect(body.code).toBe("last_page_admin")
    expect(body.message).toContain("tasks")
    expect(roles.findFirst((query) => query.where({ id: "rol_sole" }))).toBeTruthy()
  })

  it("reports page_admin for bulk-deleted Roles that are sole Page admins", async () => {
    const admin = await login("admin@example.com", "adminpass")
    await roles.create({
      id: "rol_sole_a",
      title: "Sole A",
      description: null,
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    await roles.create({
      id: "rol_free",
      title: "Free Role",
      description: null,
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    expect(tasksPage).toBeTruthy()
    if (!tasksPage) throw new Error("tasks page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.admins = [{ type: "role", id: "rol_sole_a" }]
      },
      strict: true,
    })

    const res = await api("/api/roles/bulk-delete", {
      method: "POST",
      token: admin.accessToken,
      body: { ids: ["rol_sole_a", "rol_free"] },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      deleted: number
      failed: Array<{ id: string; reason: string }>
    }
    expect(body.deleted).toBe(1)
    expect(body.failed).toContainEqual({ id: "rol_sole_a", reason: "page_admin" })
    expect(roles.findFirst((query) => query.where({ id: "rol_sole_a" }))).toBeTruthy()
    expect(roles.findFirst((query) => query.where({ id: "rol_free" }))).toBeUndefined()
    // The blocked Role's Page definition is untouched.
    expect(pages.findFirst((query) => query.where({ id: "tasks" }))?.admins).toEqual([
      { type: "role", id: "rol_sole_a" },
    ])
  })

  describe("create page", () => {
    interface CreatedPageShape extends PageDefinitionShape {
      accessMode: string
      admins: PageSubjectShape[]
      permissions: Array<PageSubjectShape & { level: string }>
      createdBy: string | null
      updatedBy: string | null
    }

    it("creates a Draft Page with the locked Administrator Role admin", async () => {
      const admin = await login("admin@example.com", "adminpass")

      const res = await api("/api/pages", {
        method: "POST",
        token: admin.accessToken,
        body: {
          slug: "reports",
          title: { en: "Reports", vi: "Báo cáo" },
          description: { en: "Read the latest numbers." },
          icon: "chart-bar",
          section: "manage",
          order: 7,
          accessMode: "private",
          admins: [{ type: "role", id: "rol_member" }],
          permissions: [{ type: "user", id: "usr_bob", level: "view" }],
        },
      })
      expect(res.status).toBe(201)
      const page = (await res.json()) as CreatedPageShape
      expect(page).toMatchObject({
        id: "reports",
        system: false,
        status: "draft",
        isHome: false,
        title: { en: "Reports", vi: "Báo cáo" },
        description: { en: "Read the latest numbers." },
        icon: "chart-bar",
        section: "manage",
        order: 7,
        accessMode: "private",
        createdBy: "usr_admin",
        updatedBy: "usr_admin",
      })
      // The Administrator Role is injected first and deduplicated.
      expect(page.admins.map((entry) => `${entry.type}:${entry.id}`)).toEqual([
        "role:rol_admin",
        "role:rol_member",
      ])
      expect(page.permissions).toContainEqual(
        expect.objectContaining({ type: "user", id: "usr_bob", level: "view" })
      )

      // The new draft appears in the Administrator's list immediately.
      const listRes = await api("/api/pages", { token: admin.accessToken })
      const list = (await listRes.json()) as PageSummaryShape[]
      expect(list.find((entry) => entry.id === "reports")).toMatchObject({
        status: "draft",
        access: { view: true, edit: true, administer: true },
      })
    })

    function createPageBody(
      overrides: Record<string, unknown> = {}
    ): Record<string, unknown> {
      return {
        slug: "custom-report",
        title: { en: "Custom Report" },
        description: null,
        icon: "file-text",
        section: null,
        order: 10,
        accessMode: "public",
        admins: [],
        permissions: [],
        ...overrides,
      }
    }

    it("returns 409 for a duplicate slug and writes nothing", async () => {
      const admin = await login("admin@example.com", "adminpass")
      const first = await api("/api/pages", {
        method: "POST",
        token: admin.accessToken,
        body: createPageBody({ slug: "unique-page" }),
      })
      expect(first.status).toBe(201)
      const before = pages.all().length

      const res = await api("/api/pages", {
        method: "POST",
        token: admin.accessToken,
        body: createPageBody({ slug: "unique-page" }),
      })
      expect(res.status).toBe(409)
      expect(((await res.json()) as { code: string }).code).toBe("duplicate_slug")
      expect(pages.all()).toHaveLength(before)
    })

    it.each([
      ["reserved slug", { slug: "login" }],
      ["uppercase slug", { slug: "Custom-Report" }],
      ["spaced slug", { slug: "custom report" }],
      ["leading hyphen", { slug: "-custom" }],
      ["trailing hyphen", { slug: "custom-" }],
      ["empty slug", { slug: "" }],
      ["non-string slug", { slug: 42 }],
    ])("rejects a %s with 422 invalid_page", async (_label, overrides) => {
      const admin = await login("admin@example.com", "adminpass")
      const res = await api("/api/pages", {
        method: "POST",
        token: admin.accessToken,
        body: createPageBody(overrides),
      })
      expect(res.status).toBe(422)
      expect(((await res.json()) as { code: string }).code).toBe("invalid_page")
    })

    it("validates titles and descriptions", async () => {
      const admin = await login("admin@example.com", "adminpass")
      const cases: Array<Record<string, unknown>> = [
        { title: undefined },
        { title: {} },
        { title: { en: "" } },
        { title: { en: "   " } },
        { title: { en: "x".repeat(101) } },
        { title: { en: "Fine", vi: "x".repeat(101) } },
        { description: { en: "x".repeat(501) } },
        { description: { vi: "x".repeat(501) } },
        { description: "not an object" },
      ]
      for (const overrides of cases) {
        const body = createPageBody(overrides)
        if ("title" in overrides && overrides.title === undefined) {
          delete body.title
        }
        const res = await api("/api/pages", {
          method: "POST",
          token: admin.accessToken,
          body,
        })
        expect(res.status).toBe(422)
        expect(((await res.json()) as { code: string }).code).toBe(
          "invalid_page"
        )
      }
    })

    it("validates icon, section, order, and access mode", async () => {
      const admin = await login("admin@example.com", "adminpass")
      const cases: Array<Record<string, unknown>> = [
        { icon: "not-an-icon" },
        { icon: undefined },
        { section: "sidebar" },
        { section: undefined },
        { order: -1 },
        { order: 1000 },
        { order: 1.5 },
        { order: "5" },
        { accessMode: "secret" },
        { accessMode: undefined },
      ]
      for (const overrides of cases) {
        const body = createPageBody(overrides)
        for (const [key, value] of Object.entries(overrides)) {
          if (value === undefined) delete body[key]
        }
        const res = await api("/api/pages", {
          method: "POST",
          token: admin.accessToken,
          body,
        })
        expect(res.status).toBe(422)
        expect(((await res.json()) as { code: string }).code).toBe(
          "invalid_page"
        )
      }
    })

    it("validates Page admins and permissions", async () => {
      const admin = await login("admin@example.com", "adminpass")
      const cases: Array<Record<string, unknown>> = [
        { admins: [{ type: "user", id: "nope" }] },
        { admins: [{ type: "role", id: "nope" }] },
        // Administrators and the Administrator Role cannot be Page subjects.
        { admins: [{ type: "user", id: "usr_admin" }] },
        { permissions: [{ type: "role", id: "rol_admin", level: "view" }] },
        // An inactive Role cannot be newly added.
        { admins: [{ type: "role", id: "rol_writer" }] },
        {
          admins: [
            { type: "role", id: "rol_member" },
            { type: "role", id: "rol_member" },
          ],
        },
        {
          admins: [{ type: "role", id: "rol_member" }],
          permissions: [{ type: "role", id: "rol_member", level: "view" }],
        },
        {
          permissions: [
            { type: "user", id: "usr_bob", level: "view" },
            { type: "user", id: "usr_bob", level: "edit" },
          ],
        },
        { permissions: [{ type: "user", id: "usr_bob", level: "admin" }] },
        { admins: "not-an-array" },
        { permissions: "not-an-array" },
      ]
      for (const overrides of cases) {
        const res = await api("/api/pages", {
          method: "POST",
          token: admin.accessToken,
          body: createPageBody(overrides),
        })
        expect(res.status).toBe(422)
        expect(((await res.json()) as { code: string }).code).toBe(
          "invalid_page"
        )
      }
    })

    it("accepts empty admins because the Administrator Role is injected", async () => {
      const admin = await login("admin@example.com", "adminpass")
      const res = await api("/api/pages", {
        method: "POST",
        token: admin.accessToken,
        body: createPageBody({ slug: "empty-admins" }),
      })
      expect(res.status).toBe(201)
      const page = (await res.json()) as CreatedPageShape
      expect(page.admins.map((entry) => entry.id)).toEqual(["rol_admin"])
    })

    it("deduplicates a submitted Administrator Role admin", async () => {
      const admin = await login("admin@example.com", "adminpass")
      const res = await api("/api/pages", {
        method: "POST",
        token: admin.accessToken,
        body: createPageBody({
          slug: "deduped-admin",
          admins: [{ type: "role", id: "rol_admin" }],
        }),
      })
      expect(res.status).toBe(201)
      const page = (await res.json()) as CreatedPageShape
      expect(page.admins.map((entry) => entry.id)).toEqual(["rol_admin"])
    })

    it("rejects unauthenticated and non-Administrator callers", async () => {
      const member = await login("member@example.com", "memberpass")
      expect(
        (
          await api("/api/pages", {
            method: "POST",
            body: createPageBody(),
          })
        ).status
      ).toBe(401)
      expect(
        (
          await api("/api/pages", {
            method: "POST",
            token: member.accessToken,
            body: createPageBody(),
          })
        ).status
      ).toBe(403)
      expect(pages.all().some((page) => page.id === "custom-report")).toBe(false)
    })

    it("keeps a new draft out of a regular User's list and navigation data", async () => {
      const admin = await login("admin@example.com", "adminpass")
      const member = await login("member@example.com", "memberpass")

      const createRes = await api("/api/pages", {
        method: "POST",
        token: admin.accessToken,
        body: createPageBody({ slug: "operations", section: "manage" }),
      })
      expect(createRes.status).toBe(201)

      const adminList = (await (
        await api("/api/pages", { token: admin.accessToken })
      ).json()) as PageSummaryShape[]
      expect(adminList.some((page) => page.id === "operations")).toBe(true)

      const memberList = (await (
        await api("/api/pages", { token: member.accessToken })
      ).json()) as PageSummaryShape[]
      expect(memberList.some((page) => page.id === "operations")).toBe(false)
      // Navigation data is the same snapshot: no published Page entry exists.
      expect(
        memberList.some(
          (page) => page.id === "operations" && page.status === "published"
        )
      ).toBe(false)
    })

    it("lets a Role Page admin from the create request read the draft", async () => {
      const admin = await login("admin@example.com", "adminpass")
      // Bob holds `rol_manager`, so a Role admin grants him access.
      const bob = await login("bob@example.com", "bobpass")

      const createRes = await api("/api/pages", {
        method: "POST",
        token: admin.accessToken,
        body: createPageBody({
          slug: "manager-draft",
          admins: [{ type: "role", id: "rol_manager" }],
        }),
      })
      expect(createRes.status).toBe(201)

      expect(
        (await api("/api/pages/manager-draft", { token: bob.accessToken }))
          .status
      ).toBe(200)

      const bobList = (await (
        await api("/api/pages", { token: bob.accessToken })
      ).json()) as PageSummaryShape[]
      expect(bobList.some((page) => page.id === "manager-draft")).toBe(true)
    })

    it("lets a User Page admin from the create request read the draft", async () => {
      const admin = await login("admin@example.com", "adminpass")
      const bob = await login("bob@example.com", "bobpass")

      const createRes = await api("/api/pages", {
        method: "POST",
        token: admin.accessToken,
        body: createPageBody({
          slug: "user-admin-draft",
          admins: [{ type: "user", id: "usr_bob" }],
        }),
      })
      expect(createRes.status).toBe(201)

      expect(
        (await api("/api/pages/user-admin-draft", { token: bob.accessToken }))
          .status
      ).toBe(200)
    })
  })
})

describe("patch pages", () => {
  function createDraftBody(overrides: Record<string, unknown> = {}) {
    return {
      slug: "custom-report",
      title: { en: "Custom Report" },
      description: null,
      icon: "file-text",
      section: null,
      order: 10,
      accessMode: "public",
      admins: [],
      permissions: [],
      ...overrides,
    }
  }

  async function createDraft(
    adminToken: string,
    overrides: Record<string, unknown> = {}
  ) {
    const res = await api("/api/pages", {
      method: "POST",
      token: adminToken,
      body: createDraftBody(overrides),
    })
    expect(res.status).toBe(201)
    return (await res.json()) as PageDefinitionShape
  }

  it("updates metadata as an Administrator and re-projects the result", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const before = pages.findFirst((query) => query.where({ id: "tasks" }))

    const res = await api("/api/pages/tasks", {
      method: "PATCH",
      token: admin.accessToken,
      body: {
        title: { en: "  Work items  ", vi: "  Công việc  " },
        description: { en: "  Everything to do.  ", vi: "  Mọi việc.  " },
        icon: "home",
        section: "preferences",
        order: 42,
      },
    })
    expect(res.status).toBe(200)
    const updated = (await res.json()) as PageDefinitionShape & {
      updatedBy: string
      updatedAt: string
    }
    expect(updated).toMatchObject({
      id: "tasks",
      status: "published",
      title: { en: "Work items", vi: "Công việc" },
      description: { en: "Everything to do.", vi: "Mọi việc." },
      icon: "home",
      section: "preferences",
      order: 42,
      updatedBy: "usr_admin",
    })
    expect(updated.updatedAt).not.toBe(before?.updatedAt)

    const stored = pages.findFirst((query) => query.where({ id: "tasks" }))
    expect(stored).toMatchObject({
      title: { en: "Work items", vi: "Công việc" },
      icon: "home",
      section: "preferences",
      order: 42,
      updatedBy: "usr_admin",
    })
  })

  it("lets that Page's Page admin update metadata and publish a draft", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")

    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    expect(tasksPage).toBeTruthy()
    if (!tasksPage) throw new Error("tasks page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.admins = [
          { type: "role", id: "rol_admin" },
          { type: "user", id: "usr_member" },
        ]
      },
      strict: true,
    })

    const metadata = await api("/api/pages/tasks", {
      method: "PATCH",
      token: member.accessToken,
      body: { title: { en: "Member renamed" }, order: 3 },
    })
    expect(metadata.status).toBe(200)
    expect((await metadata.json()) as PageDefinitionShape).toMatchObject({
      id: "tasks",
      title: { en: "Member renamed" },
      order: 3,
    })

    await createDraft(admin.accessToken, {
      slug: "member-draft",
      admins: [{ type: "user", id: "usr_member" }],
    })
    const publish = await api("/api/pages/member-draft", {
      method: "PATCH",
      token: member.accessToken,
      body: { status: "published" },
    })
    expect(publish.status).toBe(200)
    expect((await publish.json()) as PageDefinitionShape).toMatchObject({
      id: "member-draft",
      status: "published",
    })
  })

  it("denies non-administrators, unauthenticated callers, and unknown Pages", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")
    const bob = await login("bob@example.com", "bobpass")

    // A regular User cannot administer the Users Page.
    expect(
      (
        await api("/api/pages/users", {
          method: "PATCH",
          token: member.accessToken,
          body: { title: { en: "Nope" } },
        })
      ).status
    ).toBe(403)
    // Bob does not administer Tasks.
    expect(
      (
        await api("/api/pages/tasks", {
          method: "PATCH",
          token: bob.accessToken,
          body: { title: { en: "Nope" } },
        })
      ).status
    ).toBe(403)
    expect(
      (await api("/api/pages/tasks", { method: "PATCH", body: {} })).status
    ).toBe(401)
    expect(
      (
        await api("/api/pages/unknown", {
          method: "PATCH",
          token: admin.accessToken,
          body: { title: { en: "Nope" } },
        })
      ).status
    ).toBe(404)
  })

  it("rejects changed slug and category but tolerates a same-value round trip", async () => {
    const admin = await login("admin@example.com", "adminpass")

    for (const body of [{ slug: "renamed" }, { system: true }]) {
      const res = await api("/api/pages/tasks", {
        method: "PATCH",
        token: admin.accessToken,
        body,
      })
      expect(res.status).toBe(422)
      expect(((await res.json()) as { code: string }).code).toBe(
        "invalid_page_update"
      )
    }
    expect(
      pages.findFirst((query) => query.where({ id: "tasks" }))
    ).toMatchObject({ id: "tasks", system: false })

    const roundTrip = await api("/api/pages/tasks", {
      method: "PATCH",
      token: admin.accessToken,
      body: { slug: "tasks", system: false, title: { en: "Still Tasks" } },
    })
    expect(roundTrip.status).toBe(200)
    expect((await roundTrip.json()) as PageDefinitionShape).toMatchObject({
      id: "tasks",
      system: false,
      title: { en: "Still Tasks" },
    })
  })

  it("validates provided metadata fields and leaves the record untouched", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const cases: Array<Record<string, unknown>> = [
      { title: {} },
      { title: { en: "" } },
      { title: { en: "x".repeat(101) } },
      { description: "not an object" },
      { description: { en: "x".repeat(501) } },
      { icon: "not-an-icon" },
      { section: "sidebar" },
      { order: -1 },
      { order: 1000 },
      { order: 1.5 },
      { status: "archived" },
      { isHome: "yes" },
      // Access settings stay on PUT.
      { accessMode: "private" },
      { admins: [] },
      { permissions: [] },
    ]

    for (const body of cases) {
      const res = await api("/api/pages/tasks", {
        method: "PATCH",
        token: admin.accessToken,
        body,
      })
      expect(res.status).toBe(422)
      expect(((await res.json()) as { code: string }).code).toBe(
        "invalid_page_update"
      )
    }
    expect(
      pages.findFirst((query) => query.where({ id: "tasks" }))
    ).toMatchObject({
      title: { en: "Tasks", vi: "Công việc" },
      icon: "clipboard-list",
      section: "manage",
      order: 1,
      status: "published",
      isHome: false,
      accessMode: "public",
    })
  })

  it("makes isHome Administrator-only", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")

    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    expect(tasksPage).toBeTruthy()
    if (!tasksPage) throw new Error("tasks page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.admins = [
          { type: "role", id: "rol_admin" },
          { type: "user", id: "usr_member" },
        ]
      },
      strict: true,
    })

    const denied = await api("/api/pages/tasks", {
      method: "PATCH",
      token: member.accessToken,
      body: { isHome: true },
    })
    expect(denied.status).toBe(403)
    expect(
      pages.findFirst((query) => query.where({ id: "tasks" }))?.isHome
    ).toBe(false)

    const allowed = await api("/api/pages/tasks", {
      method: "PATCH",
      token: admin.accessToken,
      body: { isHome: true },
    })
    expect(allowed.status).toBe(200)
  })

  it("moves Home atomically and keeps exactly one Home Page", async () => {
    const admin = await login("admin@example.com", "adminpass")

    expect(
      pages.all().filter((page) => page.isHome).map((page) => page.id)
    ).toEqual(["dashboard"])

    const res = await api("/api/pages/tasks", {
      method: "PATCH",
      token: admin.accessToken,
      body: { isHome: true },
    })
    expect(res.status).toBe(200)
    expect((await res.json()) as PageDefinitionShape).toMatchObject({
      id: "tasks",
      isHome: true,
    })

    const homes = pages.all().filter((page) => page.isHome)
    expect(homes).toHaveLength(1)
    expect(homes[0]?.id).toBe("tasks")
    expect(
      pages.findFirst((query) => query.where({ id: "dashboard" }))?.isHome
    ).toBe(false)
  })

  it("rejects Home on a draft and allows publishing it as Home in one patch", async () => {
    const admin = await login("admin@example.com", "adminpass")
    await createDraft(admin.accessToken, { slug: "draft-home" })

    const rejected = await api("/api/pages/draft-home", {
      method: "PATCH",
      token: admin.accessToken,
      body: { isHome: true },
    })
    expect(rejected.status).toBe(409)
    expect(((await rejected.json()) as { code: string }).code).toBe(
      "page_not_published"
    )
    expect(
      pages.findFirst((query) => query.where({ id: "draft-home" }))?.isHome
    ).toBe(false)

    const combined = await api("/api/pages/draft-home", {
      method: "PATCH",
      token: admin.accessToken,
      body: { status: "published", isHome: true },
    })
    expect(combined.status).toBe(200)
    expect((await combined.json()) as PageDefinitionShape).toMatchObject({
      id: "draft-home",
      status: "published",
      isHome: true,
    })
    expect(pages.all().filter((page) => page.isHome).map((page) => page.id)).toEqual(
      ["draft-home"]
    )
  })

  it("refuses to unpublish the current Home Page", async () => {
    const admin = await login("admin@example.com", "adminpass")

    const res = await api("/api/pages/dashboard", {
      method: "PATCH",
      token: admin.accessToken,
      body: { status: "draft" },
    })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { code: string }).code).toBe("home_page")
    expect(
      pages.findFirst((query) => query.where({ id: "dashboard" }))
    ).toMatchObject({ status: "published", isHome: true })
  })

  it("also refuses to clear isHome on the current Home Page", async () => {
    const admin = await login("admin@example.com", "adminpass")

    const res = await api("/api/pages/dashboard", {
      method: "PATCH",
      token: admin.accessToken,
      body: { isHome: false },
    })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { code: string }).code).toBe("home_page")

    const noop = await api("/api/pages/tasks", {
      method: "PATCH",
      token: admin.accessToken,
      body: { isHome: false },
    })
    expect(noop.status).toBe(200)
  })

  it("refuses to unpublish a System Page and treats published as a no-op", async () => {
    const admin = await login("admin@example.com", "adminpass")

    const unpublish = await api("/api/pages/users", {
      method: "PATCH",
      token: admin.accessToken,
      body: { status: "draft" },
    })
    expect(unpublish.status).toBe(409)
    expect(((await unpublish.json()) as { code: string }).code).toBe(
      "system_page"
    )
    expect(
      pages.findFirst((query) => query.where({ id: "users" }))
    ).toMatchObject({ status: "published", system: true })

    const republish = await api("/api/pages/users", {
      method: "PATCH",
      token: admin.accessToken,
      body: { status: "published" },
    })
    expect(republish.status).toBe(200)
    expect((await republish.json()) as PageDefinitionShape).toMatchObject({
      id: "users",
      status: "published",
      system: true,
    })
  })

  it("publishes a draft and makes it visible in the shared list", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")
    await createDraft(admin.accessToken, {
      slug: "publishable",
      section: "manage",
      order: 20,
    })

    const before = (await (
      await api("/api/pages", { token: member.accessToken })
    ).json()) as PageSummaryShape[]
    expect(before.some((page) => page.id === "publishable")).toBe(false)

    const res = await api("/api/pages/publishable", {
      method: "PATCH",
      token: admin.accessToken,
      body: { status: "published" },
    })
    expect(res.status).toBe(200)

    const after = (await (
      await api("/api/pages", { token: member.accessToken })
    ).json()) as PageSummaryShape[]
    expect(after.find((page) => page.id === "publishable")).toMatchObject({
      status: "published",
      section: "manage",
      order: 20,
    })
  })
})

describe("delete pages", () => {
  async function createDraft(adminToken: string, slug: string) {
    const res = await api("/api/pages", {
      method: "POST",
      token: adminToken,
      body: {
        slug,
        title: { en: "Custom Report" },
        description: null,
        icon: "file-text",
        section: null,
        order: 10,
        accessMode: "public",
        admins: [],
        permissions: [],
      },
    })
    expect(res.status).toBe(201)
    return (await res.json()) as PageDefinitionShape
  }

  it("hard-deletes a Custom Page for an Administrator and removes it from the list", async () => {
    const admin = await login("admin@example.com", "adminpass")
    await createDraft(admin.accessToken, "custom-report")

    const res = await api("/api/pages/custom-report", {
      method: "DELETE",
      token: admin.accessToken,
    })
    expect(res.status).toBe(204)
    expect(await res.text()).toBe("")
    expect(
      pages.findFirst((query) => query.where({ id: "custom-report" }))
    ).toBeUndefined()

    const list = (await (
      await api("/api/pages", { token: admin.accessToken })
    ).json()) as PageSummaryShape[]
    expect(list.some((page) => page.id === "custom-report")).toBe(false)
  })

  it("rejects unauthenticated and non-Administrator callers, including a Page admin", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")
    const bob = await login("bob@example.com", "bobpass")
    await createDraft(admin.accessToken, "custom-report")

    expect(
      (await api("/api/pages/custom-report", { method: "DELETE" })).status
    ).toBe(401)
    expect(
      (
        await api("/api/pages/custom-report", {
          method: "DELETE",
          token: bob.accessToken,
        })
      ).status
    ).toBe(403)

    // A Page admin administers the Page, but deletion stays Administrator-only.
    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    expect(tasksPage).toBeTruthy()
    if (!tasksPage) throw new Error("tasks page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.admins = [
          { type: "role", id: "rol_admin" },
          { type: "user", id: "usr_member" },
        ]
      },
      strict: true,
    })
    expect(
      (
        await api("/api/pages/tasks", {
          method: "DELETE",
          token: member.accessToken,
        })
      ).status
    ).toBe(403)

    expect(
      pages.findFirst((query) => query.where({ id: "custom-report" }))
    ).toBeTruthy()
    expect(pages.findFirst((query) => query.where({ id: "tasks" }))).toBeTruthy()
  })

  it("refuses to delete a System Page and the current Home Page", async () => {
    const admin = await login("admin@example.com", "adminpass")

    const systemRes = await api("/api/pages/users", {
      method: "DELETE",
      token: admin.accessToken,
    })
    expect(systemRes.status).toBe(409)
    expect(((await systemRes.json()) as { code: string }).code).toBe(
      "system_page"
    )
    expect(
      pages.findFirst((query) => query.where({ id: "users" }))
    ).toBeTruthy()

    const homeRes = await api("/api/pages/dashboard", {
      method: "DELETE",
      token: admin.accessToken,
    })
    expect(homeRes.status).toBe(409)
    expect(((await homeRes.json()) as { code: string }).code).toBe("home_page")
    expect(
      pages.findFirst((query) => query.where({ id: "dashboard" }))
    ).toBeTruthy()
  })

  it("returns 404 for an unknown or invalid slug", async () => {
    const admin = await login("admin@example.com", "adminpass")
    expect(
      (
        await api("/api/pages/unknown-page", {
          method: "DELETE",
          token: admin.accessToken,
        })
      ).status
    ).toBe(404)
    expect(
      (
        await api("/api/pages/Not_A_Slug", {
          method: "DELETE",
          token: admin.accessToken,
        })
      ).status
    ).toBe(404)
  })

  it("fails closed for a deleted Page's endpoint claims, and resetDb restores them", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")

    expect(
      (await api("/api/tasks", { token: member.accessToken })).status
    ).toBe(200)

    // Tasks is a seeded Custom Page and Dashboard is home, so it is deletable.
    expect(
      (
        await api("/api/pages/tasks", {
          method: "DELETE",
          token: admin.accessToken,
        })
      ).status
    ).toBe(204)

    // The deleted definition's manifest claim grants nothing, even to an
    // Administrator, so both reads and writes fail closed.
    expect(
      (await api("/api/tasks", { token: member.accessToken })).status
    ).toBe(403)
    expect((await api("/api/tasks", { token: admin.accessToken })).status).toBe(
      403
    )

    await resetDb()
    const restoredAdmin = await login("admin@example.com", "adminpass")
    const restoredMember = await login("member@example.com", "memberpass")
    expect(
      (await api("/api/tasks", { token: restoredMember.accessToken })).status
    ).toBe(200)
    expect(
      (await api("/api/tasks", { token: restoredAdmin.accessToken })).status
    ).toBe(200)
  })
})

describe("tasks page access enforcement", () => {
  async function setTasksAccess(adminToken: string, body: unknown) {
    const res = await api("/api/pages/tasks", {
      method: "PUT",
      token: adminToken,
      body,
    })
    expect(res.status).toBe(200)
  }

  it("requires Tasks view for reads and Tasks edit for writes", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")

    // Public by default: a member has edit and can create.
    expect(
      (await api("/api/tasks", { method: "POST", token: member.accessToken, body: { title: "Member create" } }))
        .status
    ).toBe(201)

    await setTasksAccess(admin.accessToken, {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [{ type: "role", id: "rol_member", level: "view" }],
    })

    expect((await api("/api/tasks", { token: member.accessToken })).status).toBe(200)
    expect(
      (await api("/api/tasks", { method: "POST", token: member.accessToken, body: { title: "Blocked" } }))
        .status
    ).toBe(403)
    expect(
      (await api("/api/tasks/tsk_001", { method: "PATCH", token: member.accessToken, body: { title: "Blocked" } }))
        .status
    ).toBe(403)
    expect(
      (await api("/api/tasks/tsk_001", { method: "DELETE", token: member.accessToken }))
        .status
    ).toBe(403)
    expect(
      (await api("/api/tasks/bulk", { method: "PATCH", token: member.accessToken, body: { ids: ["tsk_001"], status: "done" } }))
        .status
    ).toBe(403)
    expect(
      (await api("/api/tasks/import", { method: "POST", token: member.accessToken, body: { dryRun: true, rows: [{ line: 2, title: "Blocked" }] } }))
        .status
    ).toBe(403)

    // Administrator bypass.
    expect((await api("/api/tasks", { token: admin.accessToken })).status).toBe(200)
    expect(
      (await api("/api/tasks", { method: "POST", token: admin.accessToken, body: { title: "Admin create" } }))
        .status
    ).toBe(201)

    // Unauthenticated callers get 401.
    expect((await api("/api/tasks")).status).toBe(401)
    expect(
      (await api("/api/tasks", { method: "POST", body: { title: "Anon" } })).status
    ).toBe(401)
  })

  it("denies a member with no Tasks permission", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")

    await setTasksAccess(admin.accessToken, {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [],
    })

    expect((await api("/api/tasks", { token: member.accessToken })).status).toBe(403)
    expect((await api("/api/tasks", { token: admin.accessToken })).status).toBe(200)
  })

  it("grants write access under a private Tasks edit permission", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")

    await setTasksAccess(admin.accessToken, {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [{ type: "role", id: "rol_member", level: "edit" }],
    })

    expect(
      (await api("/api/tasks/import", { method: "POST", token: member.accessToken, body: { dryRun: true, rows: [{ line: 2, title: "Import" }] } }))
        .status
    ).toBe(200)
    expect(
      (await api("/api/tasks", { method: "POST", token: member.accessToken, body: { title: "Member edit create" } }))
        .status
    ).toBe(201)
  })
})

describe("users and roles page access enforcement", () => {
  async function setPageAccess(
    adminToken: string,
    pageId: string,
    body: unknown
  ) {
    const res = await api(`/api/pages/${pageId}`, {
      method: "PUT",
      token: adminToken,
      body,
    })
    expect(res.status).toBe(200)
  }

  it("requires Users view or Tasks view for GET /users", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")

    // Seeded: the member has Users view, and Tasks is public.
    expect(
      (await api("/api/users", { token: member.accessToken })).status
    ).toBe(200)

    // Tasks view alone still allows the User catalogue (auxiliary read).
    await setPageAccess(admin.accessToken, "users", {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [],
    })
    expect(
      (await api("/api/users", { token: member.accessToken })).status
    ).toBe(200)

    // Neither Users nor Tasks view denies it.
    await setPageAccess(admin.accessToken, "tasks", {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [],
    })
    expect(
      (await api("/api/users", { token: member.accessToken })).status
    ).toBe(403)

    // An Administrator bypasses; an unauthenticated caller gets 401.
    expect(
      (await api("/api/users", { token: admin.accessToken })).status
    ).toBe(200)
    expect((await api("/api/users")).status).toBe(401)
  })

  it("fails closed for the User catalogue when no Page grants it", async () => {
    const member = await login("member@example.com", "memberpass")

    // The generated Tasks manifest still claims GET /users, but a claim grants
    // only while its Page definition exists. Remove both Pages that could
    // grant the auxiliary read; the endpoint must deny (ADR-0028).
    for (const id of ["users", "tasks"]) {
      const page = pages.findFirst((query) => query.where({ id }))
      if (!page) throw new Error(`${id} Page seed missing`)
      pages.delete(page)
    }

    expect((await api("/api/users", { token: member.accessToken })).status).toBe(
      403
    )
    expect((await api("/api/users")).status).toBe(401)
  })

  it("requires Roles view or Users view for GET /roles and Roles view for a single role", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")

    expect(
      (await api("/api/roles", { token: member.accessToken })).status
    ).toBe(200)
    expect(
      (await api("/api/roles/rol_admin", { token: member.accessToken })).status
    ).toBe(200)

    // Users view alone still allows the Role catalogue (auxiliary read)…
    await setPageAccess(admin.accessToken, "roles", {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [],
    })
    expect(
      (await api("/api/roles", { token: member.accessToken })).status
    ).toBe(200)
    // …but a single Role still requires Roles view.
    expect(
      (await api("/api/roles/rol_admin", { token: member.accessToken })).status
    ).toBe(403)

    // Neither Users nor Roles view denies the catalogue.
    await setPageAccess(admin.accessToken, "users", {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [],
    })
    expect(
      (await api("/api/roles", { token: member.accessToken })).status
    ).toBe(403)

    expect(
      (await api("/api/roles", { token: admin.accessToken })).status
    ).toBe(200)
    expect((await api("/api/roles")).status).toBe(401)
  })

  it("lets a Roles-edit holder write Roles but keeps the System Role lifecycle", async () => {
    const admin = await login("admin@example.com", "adminpass")
    await setPageAccess(admin.accessToken, "roles", {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [{ type: "role", id: "rol_member", level: "edit" }],
    })
    const member = await login("member@example.com", "memberpass")

    // Create and update follow Roles edit.
    const create = await api("/api/roles", {
      method: "POST",
      token: member.accessToken,
      body: { title: "Editor Made" },
    })
    expect(create.status).toBe(201)
    const created = (await create.json()) as { id: string }
    expect(
      (
        await api(`/api/roles/${created.id}`, {
          method: "PATCH",
          token: member.accessToken,
          body: { description: "changed" },
        })
      ).status
    ).toBe(200)

    // The System Role lifecycle is unchanged for a non-Administrator editor.
    expect(
      (
        await api("/api/roles/rol_admin", {
          method: "DELETE",
          token: member.accessToken,
        })
      ).status
    ).toBe(409)
    expect(
      (
        await api("/api/roles/rol_member", {
          method: "PATCH",
          token: member.accessToken,
          body: { status: "inactive" },
        })
      ).status
    ).toBe(409)

    // Bulk delete follows Roles edit and reports per-row reasons.
    const bulkDelete = await api("/api/roles/bulk-delete", {
      method: "POST",
      token: member.accessToken,
      body: { ids: [created.id] },
    })
    expect(bulkDelete.status).toBe(200)
    expect(
      ((await bulkDelete.json()) as { deleted: number }).deleted
    ).toBe(1)
  })

  it("lets a Users-edit holder replace non-Administrator Role sets and delete non-Administrators", async () => {
    const admin = await login("admin@example.com", "adminpass")
    await setPageAccess(admin.accessToken, "users", {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [{ type: "role", id: "rol_member", level: "edit" }],
    })
    const member = await login("member@example.com", "memberpass")

    const replace = await api("/api/users/usr_bob/roles", {
      method: "PUT",
      token: member.accessToken,
      body: { roleIds: ["rol_member", "rol_developer"] },
    })
    expect(replace.status).toBe(200)

    expect(
      (
        await api("/api/users/usr_bob", {
          method: "DELETE",
          token: member.accessToken,
        })
      ).status
    ).toBe(204)
  })

  it("enforces the Administrator carve-out on Role sets and deletion", async () => {
    const admin = await login("admin@example.com", "adminpass")
    await users.create({
      id: "usr_admin_plus",
      name: "Admin Plus",
      email: "adminplus@example.com",
      roleIds: ["rol_admin", "rol_member"],
      password: "adminpluspass",
      createdAt: "2026-01-01T00:00:00.000Z",
    })
    await setPageAccess(admin.accessToken, "users", {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [{ type: "role", id: "rol_member", level: "edit" }],
    })
    const member = await login("member@example.com", "memberpass")

    // A non-Administrator cannot add the Administrator Role…
    const addAdmin = await api("/api/users/usr_member/roles", {
      method: "PUT",
      token: member.accessToken,
      body: { roleIds: ["rol_member", "rol_admin"] },
    })
    expect(addAdmin.status).toBe(403)
    expect(((await addAdmin.json()) as { code: string }).code).toBe("forbidden")

    // …or remove it from an admin-holding target…
    const removeAdmin = await api("/api/users/usr_admin_plus/roles", {
      method: "PUT",
      token: member.accessToken,
      body: { roleIds: ["rol_member"] },
    })
    expect(removeAdmin.status).toBe(403)

    // …but may change other Roles when Administrator membership is unchanged.
    const keepAdmin = await api("/api/users/usr_admin_plus/roles", {
      method: "PUT",
      token: member.accessToken,
      body: { roleIds: ["rol_admin", "rol_developer"] },
    })
    expect(keepAdmin.status).toBe(200)

    // A non-Administrator cannot delete a User holding the Administrator Role…
    expect(
      (
        await api("/api/users/usr_admin", {
          method: "DELETE",
          token: member.accessToken,
        })
      ).status
    ).toBe(403)

    // …while an Administrator still can.
    expect(
      (
        await api("/api/users/usr_admin_plus", {
          method: "DELETE",
          token: admin.accessToken,
        })
      ).status
    ).toBe(204)
  })

  it("still guards a Users-edit holder against orphaning a Page", async () => {
    const admin = await login("admin@example.com", "adminpass")
    await users.create({
      id: "usr_sole_editor",
      name: "Sole Editor",
      email: "sole-editor@example.com",
      roleIds: ["rol_member"],
      password: "solepass",
      createdAt: "2026-01-01T00:00:00.000Z",
    })
    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    expect(tasksPage).toBeTruthy()
    if (!tasksPage) throw new Error("tasks page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.admins = [{ type: "user", id: "usr_sole_editor" }]
      },
      strict: true,
    })
    await setPageAccess(admin.accessToken, "users", {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [{ type: "role", id: "rol_member", level: "edit" }],
    })
    const member = await login("member@example.com", "memberpass")

    const res = await api("/api/users/usr_sole_editor", {
      method: "DELETE",
      token: member.accessToken,
    })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { code: string }).code).toBe("last_page_admin")
  })
})

describe("dashboard page access enforcement", () => {
  async function setDashboardAccess(adminToken: string, body: unknown) {
    const res = await api("/api/pages/dashboard", {
      method: "PUT",
      token: adminToken,
      body,
    })
    expect(res.status).toBe(200)
  }

  it("requires Dashboard view for the summary (401/403, Administrator bypass)", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")

    // Seeded public: a member can read the summary.
    expect(
      (await api("/api/dashboard/summary", { token: member.accessToken })).status
    ).toBe(200)

    await setDashboardAccess(admin.accessToken, {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [],
    })

    expect(
      (await api("/api/dashboard/summary", { token: member.accessToken })).status
    ).toBe(403)
    expect(
      (await api("/api/dashboard/summary", { token: admin.accessToken })).status
    ).toBe(200)
    expect((await api("/api/dashboard/summary")).status).toBe(401)
  })
})

describe("tasks export", () => {
  async function setTasksAccess(adminToken: string, body: unknown) {
    const res = await api("/api/pages/tasks", {
      method: "PUT",
      token: adminToken,
      body,
    })
    expect(res.status).toBe(200)
  }

  it("requires Tasks view (401/403, Administrator bypass)", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")

    // Seeded public: a member can export.
    expect(
      (await api("/api/tasks/export", { token: member.accessToken })).status
    ).toBe(200)

    await setTasksAccess(admin.accessToken, {
      accessMode: "private",
      admins: SEEDED_ADMIN,
      permissions: [],
    })

    expect(
      (await api("/api/tasks/export", { token: member.accessToken })).status
    ).toBe(403)
    expect(
      (await api("/api/tasks/export", { token: admin.accessToken })).status
    ).toBe(200)
    expect((await api("/api/tasks/export")).status).toBe(401)
  })

  it("returns the RFC 4180 CSV with header, live assignee emails, and the attachment disposition", async () => {
    const admin = await login("admin@example.com", "adminpass")
    await tasks.create({
      id: "tsk_export_probe",
      title: 'Export probe, "quoted"',
      description: "Line one\nLine two",
      status: "todo",
      priority: "low",
      assigneeId: "usr_admin",
      dueDate: "2026-12-02T10:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    await tasks.create({
      id: "tsk_export_unassigned",
      title: "Export probe unassigned",
      description: null,
      status: "done",
      priority: null,
      assigneeId: null,
      dueDate: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })

    const res = await api("/api/tasks/export?q=export+probe", {
      token: admin.accessToken,
    })
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toContain("text/csv")
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="tasks.csv"'
    )
    expect(res.headers.get("x-total-count")).toBeNull()

    const text = await res.text()
    const lines = text.split("\r\n")
    expect(lines[0]).toBe("id,title,description,status,priority,assignee,dueDate")
    expect(lines).toContain(
      'tsk_export_probe,"Export probe, ""quoted""","Line one\nLine two",todo,low,admin@example.com,2026-12-02T10:00:00.000Z'
    )
    expect(lines).toContain(
      "tsk_export_unassigned,Export probe unassigned,,done,,,"
    )
    expect(text.endsWith("\r\n")).toBe(true)
  })

  it("returns a header-only file for zero matches", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const res = await api("/api/tasks/export?q=no-such-task", {
      token: admin.accessToken,
    })
    expect(res.status).toBe(200)

    const text = await res.text()
    expect(text).toBe("id,title,description,status,priority,assignee,dueDate\r\n")
  })

  it("reuses the Task list filter validation for export", async () => {
    const admin = await login("admin@example.com", "adminpass")
    expect(
      (await api("/api/tasks/export?status=nope", { token: admin.accessToken }))
        .status
    ).toBe(400)
  })
})

describe("endpoint manifest contract (#154)", () => {
  function deletePageDefinition(id: string): void {
    const page = pages.findFirst((query) => query.where({ id }))
    if (!page) throw new Error(`${id} Page seed missing`)
    pages.delete(page)
  }

  it("grants the User catalogue through the Tasks claim alone", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")

    // Remove the member's System Users view; only the Tasks manifest claim can
    // still open the catalogue (the static Tasks arm is gone).
    expect(
      (
        await api("/api/pages/users", {
          method: "PUT",
          token: admin.accessToken,
          body: {
            accessMode: "private",
            admins: SEEDED_ADMIN,
            permissions: [],
          },
        })
      ).status
    ).toBe(200)

    expect(
      (await api("/api/users", { token: member.accessToken })).status
    ).toBe(200)
  })

  it("fails closed for Tasks endpoints when the Tasks definition is deleted", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")

    deletePageDefinition("tasks")

    // Reads and writes both lose their claim, including for an Administrator:
    // the resolver grants only while the claim's Page definition exists.
    expect(
      (await api("/api/tasks", { token: member.accessToken })).status
    ).toBe(403)
    expect(
      (await api("/api/tasks/export", { token: member.accessToken })).status
    ).toBe(403)
    expect(
      (
        await api("/api/tasks", {
          method: "POST",
          token: member.accessToken,
          body: { title: "No Page, no write" },
        })
      ).status
    ).toBe(403)
    expect(
      (
        await api("/api/tasks/bulk", {
          method: "PATCH",
          token: member.accessToken,
          body: { ids: ["tsk_001"], status: "done" },
        })
      ).status
    ).toBe(403)
    expect(
      (
        await api("/api/tasks/import", {
          method: "POST",
          token: member.accessToken,
          body: { dryRun: true, rows: [{ line: 2, title: "Blocked" }] },
        })
      ).status
    ).toBe(403)
    expect(
      (
        await api("/api/tasks/tsk_001", {
          method: "PATCH",
          token: member.accessToken,
          body: { title: "Blocked" },
        })
      ).status
    ).toBe(403)
    expect(
      (
        await api("/api/tasks/tsk_001", {
          method: "DELETE",
          token: member.accessToken,
        })
      ).status
    ).toBe(403)

    // The same fail-closed decision applies to an Administrator.
    expect((await api("/api/tasks", { token: admin.accessToken })).status).toBe(
      403
    )

    // Unauthenticated callers still get 401 before any Page lookup.
    expect((await api("/api/tasks")).status).toBe(401)

    // The System Users guard still opens the catalogue independently.
    expect(
      (await api("/api/users", { token: member.accessToken })).status
    ).toBe(200)
  })

  it("fails closed for the Dashboard summary when the Dashboard definition is deleted", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")

    deletePageDefinition("dashboard")

    expect(
      (await api("/api/dashboard/summary", { token: member.accessToken }))
        .status
    ).toBe(403)
    expect(
      (await api("/api/dashboard/summary", { token: admin.accessToken })).status
    ).toBe(403)
    expect((await api("/api/dashboard/summary")).status).toBe(401)
  })

  it("still grants Tasks endpoints to an Administrator while the definition exists", async () => {
    const admin = await login("admin@example.com", "adminpass")
    expect((await api("/api/tasks", { token: admin.accessToken })).status).toBe(
      200
    )
  })
})

/**
 * The `reports` fixture Page proves the complete Custom Page workflow: the
 * manifest claims endpoints, the API creates and publishes the definition, and
 * the shared resolver enforces the Page's View and Edit levels (ADR-0028).
 */
describe("custom Page endpoint workflow (#158)", () => {
  const reportsCreateBody = {
    slug: "reports",
    title: { en: "Reports" },
    description: { en: "Generated reports for the team." },
    icon: "chart-bar",
    section: "manage" as const,
    order: 10,
    accessMode: "private",
    admins: [] as Array<{ type: "role"; id: string }>,
    permissions: [] as Array<{
      type: "role"
      id: string
      level: "view" | "edit"
    }>,
  }

  async function createReportsPage(
    adminToken: string,
    overrides: Partial<typeof reportsCreateBody> = {}
  ): Promise<void> {
    const response = await api("/api/pages", {
      method: "POST",
      token: adminToken,
      body: { ...reportsCreateBody, ...overrides },
    })
    expect(response.status).toBe(201)
  }

  async function publishReportsPage(adminToken: string): Promise<void> {
    const response = await api("/api/pages/reports", {
      method: "PATCH",
      token: adminToken,
      body: { status: "published" },
    })
    expect(response.status).toBe(200)
  }

  it("ignores a manifest without a Page definition and warns once per slug", async () => {
    resetOrphanManifestWarnings()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const admin = await login("admin@example.com", "adminpass")

      // The generated artifact ships the reports claims, but no definition
      // exists until an Administrator creates one.
      expect(
        (await api("/api/reports/summary", { token: admin.accessToken })).status
      ).toBe(403)
      expect(
        (
          await api("/api/reports/refresh", {
            method: "POST",
            token: admin.accessToken,
          })
        ).status
      ).toBe(403)

      const reportsWarnings = warn.mock.calls.filter((call) =>
        String(call[0]).includes("reports")
      )
      expect(reportsWarnings).toHaveLength(1)
    } finally {
      warn.mockRestore()
    }
  })

  it("enforces View and Edit after publishing and fails closed on deletion", async () => {
    const admin = await login("admin@example.com", "adminpass")
    const member = await login("member@example.com", "memberpass")
    const bob = await login("bob@example.com", "bobpass")

    await createReportsPage(admin.accessToken, {
      permissions: [
        { type: "role", id: "rol_member", level: "view" },
        // Bob holds the Manager Role in addition to Member.
        { type: "role", id: "rol_manager", level: "edit" },
      ],
    })

    // Before publication the Page exists, so the claims are not orphans; the
    // access levels still apply to whatever the resolver is asked.
    await publishReportsPage(admin.accessToken)

    // Unauthenticated callers get 401 before any Page lookup.
    expect((await api("/api/reports/summary")).status).toBe(401)
    expect(
      (await api("/api/reports/refresh", { method: "POST" })).status
    ).toBe(401)

    // A Member with a View permission may read, but may not refresh.
    const memberSummary = await api("/api/reports/summary", {
      token: member.accessToken,
    })
    expect(memberSummary.status).toBe(200)
    const summary = (await memberSummary.json()) as {
      totalTasks: number
      generatedAt: string
    }
    expect(summary.totalTasks).toBeGreaterThan(0)
    expect(Number.isNaN(Date.parse(summary.generatedAt))).toBe(false)
    expect(
      (
        await api("/api/reports/refresh", {
          method: "POST",
          token: member.accessToken,
        })
      ).status
    ).toBe(403)

    // Bob holds the Member View and Manager Edit permissions; edit implies
    // view, and the union of his Roles grants both levels.
    expect(
      (await api("/api/reports/summary", { token: bob.accessToken })).status
    ).toBe(200)
    const refreshed = await api("/api/reports/refresh", {
      method: "POST",
      token: bob.accessToken,
    })
    expect(refreshed.status).toBe(200)
    expect(await refreshed.json()).toMatchObject({
      totalTasks: summary.totalTasks,
    })

    // An Administrator reaches both levels without an explicit Page grant.
    expect(
      (await api("/api/reports/summary", { token: admin.accessToken })).status
    ).toBe(200)
    expect(
      (
        await api("/api/reports/refresh", {
          method: "POST",
          token: admin.accessToken,
        })
      ).status
    ).toBe(200)

    // Deleting the definition leaves the claims in the artifact but grants
    // nothing, even to an Administrator: both endpoints fail closed.
    const reportsPage = pages.findFirst(
      (query) => query.where({ id: "reports" })
    )
    if (!reportsPage) throw new Error("reports Page definition missing")
    pages.delete(reportsPage)

    for (const token of [
      member.accessToken,
      bob.accessToken,
      admin.accessToken,
    ]) {
      expect((await api("/api/reports/summary", { token })).status).toBe(403)
      expect(
        (await api("/api/reports/refresh", { method: "POST", token })).status
      ).toBe(403)
    }
    expect((await api("/api/reports/summary")).status).toBe(401)
    expect(
      (await api("/api/reports/refresh", { method: "POST" })).status
    ).toBe(401)
  })
})
