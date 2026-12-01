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
  handlers,
  latestPendingResetToken,
  resetDb,
  roles,
  tasks,
  users,
  type TokenClaims,
} from "../src/index"
import { signToken } from "../src/auth"
import {
  subscribeToTaskLiveEvents,
  type TaskLiveEvent,
} from "../src/live-events"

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
    roleId: "rol_member",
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
    roleId: string
    hasPassword: boolean
    role: { id: string; title: string; status: string }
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
        roleId: string
        hasPassword: boolean
        role: { id: string; title: string; status: string }
      }
    }
    expect(registered.accessToken).toBeTruthy()
    expect(registered.refreshToken).toBeTruthy()
    expect(registered.user.roleId).toBe("rol_member")
    expect(registered.user.role).toEqual({
      id: "rol_member",
      title: "Member",
      status: "active",
    })
    expect(registered.user.email).toBe("new@example.com")
    expect(registered.user.hasPassword).toBe(true)

    const loginRes = await api("/api/auth/login", {
      method: "POST",
      body: { email: "new@example.com", password: "secret" },
    })
    expect(loginRes.status).toBe(200)
    const loggedIn = (await loginRes.json()) as {
      user: {
        roleId: string
        hasPassword: boolean
        role: { id: string; title: string }
      }
    }
    expect(loggedIn.user.roleId).toBe("rol_member")
    expect(loggedIn.user.hasPassword).toBe(true)
    expect(loggedIn.user.role).toMatchObject({
      id: "rol_member",
      title: "Member",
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
      user: { roleId: string; role: { id: string; title: string } }
    }
    expect(data.accessToken).toBeTruthy()
    expect(data.refreshToken).toBeTruthy()
    expect(data.user.roleId).toBe("rol_member")
    expect(data.user.role).toMatchObject({
      id: "rol_member",
      title: "Member",
    })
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
      roleId: "rol_member",
      hasPassword: false,
      role: { id: "rol_member", title: "Member", status: "active" },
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
    })
    expect(profile).not.toHaveProperty("googleSub")
  })

  it("matches a returning identity by Google subject without creating a duplicate", async () => {
    const first = await signInWithGoogle(googleIdToken(validGoogleClaims()))
    const second = await signInWithGoogle(googleIdToken(validGoogleClaims()))

    expect(first.response.status).toBe(200)
    expect(second.response.status).toBe(200)
    expect(second.body.user?.id).toBe(first.body.user?.id)
    expect(await listUsersCount()).toBe(3)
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
    expect(await listUsersCount()).toBe(3)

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
    expect(await listUsersCount()).toBe(3)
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
    expect(await listUsersCount()).toBe(2)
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
    expect(await listUsersCount()).toBe(2)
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
    expect(await listUsersCount()).toBe(2)
  })

  it("rejects an unverified email with 401 invalid_google_token", async () => {
    for (const emailVerified of [false, "true", 1, undefined]) {
      const { response, body } = await signInWithGoogle(
        googleIdToken(validGoogleClaims({ email_verified: emailVerified }))
      )
      expect(response.status).toBe(401)
      expect(body).toMatchObject({ code: "invalid_google_token" })
    }
    expect(await listUsersCount()).toBe(2)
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

    const changed = await api(`/api/users/${id}/role`, {
      method: "PATCH",
      token: adminToken,
      body: { roleId: "rol_admin" },
    })
    expect(changed.status).toBe(200)

    const again = await signInWithGoogle(googleIdToken(validGoogleClaims()))
    expect(again.body.user?.id).toBe(id)
    expect(again.body.user?.roleId).toBe("rol_admin")
    expect(again.body.user?.role).toMatchObject({
      id: "rol_admin",
      title: "Administrator",
    })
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
    expect(await listUsersCount()).toBe(3)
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
      roleId: "rol_member",
      type: "access",
    })
    const res = await api("/api/users/me", { token: legacy })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { id: string }).id).toBe("usr_member")
  })

  it("rejects a token whose password version is malformed", async () => {
    const malformedAccess = signToken({
      sub: "usr_member",
      roleId: "rol_member",
      type: "access",
      passwordVersion: "1",
    } as unknown as TokenClaims)
    expect(
      (await api("/api/users/me", { token: malformedAccess })).status
    ).toBe(401)

    const malformedRefresh = signToken({
      sub: "usr_member",
      roleId: "rol_member",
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

  it("lists users with a role id and embedded summary, without passwords", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users", { token: accessToken })
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{
      id: string
      email: string
      roleId: string
      hasPassword: boolean
      role: { id: string; title: string; status: string }
      password?: unknown
    }>
    expect(list.length).toBe(2)
    const admin = list.find((user) => user.id === "usr_admin")
    expect(admin).toMatchObject({
      roleId: "rol_admin",
      role: { id: "rol_admin", title: "Administrator", status: "active" },
    })
    const member = list.find((user) => user.id === "usr_member")
    expect(member).toMatchObject({
      roleId: "rol_member",
      role: { id: "rol_member", title: "Member", status: "active" },
    })
    for (const user of list) {
      expect(user).not.toHaveProperty("password")
      expect(user.hasPassword).toBe(true)
      expect(typeof user.roleId).toBe("string")
      expect(typeof user.role.id).toBe("string")
      expect(typeof user.role.title).toBe("string")
      expect(["active", "inactive"]).toContain(user.role.status)
    }
  })

  it("keeps describing an inactive Role a User already holds", async () => {
    await users.create({
      id: "usr_inactive_holder",
      name: "Inactive Holder",
      email: "inactive@example.com",
      roleId: "rol_demo_02",
      password: "inactivepass",
      createdAt: "2026-01-01T00:00:00.000Z",
    })

    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users?roleId=rol_demo_02", {
      token: accessToken,
    })
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{
      id: string
      roleId: string
      role: { id: string; title: string; status: string }
    }>
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({
      id: "usr_inactive_holder",
      roleId: "rol_demo_02",
      role: {
        id: "rol_demo_02",
        title: "Demo Role 02",
        status: "inactive",
      },
    })
  })

  it("filters users by role identity", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const members = await api("/api/users?roleId=rol_member", {
      token: accessToken,
    })
    expect(members.status).toBe(200)
    expect(members.headers.get("x-total-count")).toBe("1")
    const memberList = (await members.json()) as Array<{ id: string }>
    expect(memberList.map((user) => user.id)).toEqual(["usr_member"])

    const admins = await api("/api/users?roleId=rol_admin", {
      token: accessToken,
    })
    expect(admins.headers.get("x-total-count")).toBe("1")
    const adminList = (await admins.json()) as Array<{ id: string }>
    expect(adminList.map((user) => user.id)).toEqual(["usr_admin"])
  })

  it("sorts users by role identity", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users?_sort=roleId&_order=asc", {
      token: accessToken,
    })
    expect(res.status).toBe(200)
    const list = (await res.json()) as Array<{ roleId: string }>
    expect(list.map((user) => user.roleId)).toEqual(["rol_admin", "rol_member"])
  })

  it("forbids a member from changing a role (403)", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/users/usr_admin/role", {
      method: "PATCH",
      token: accessToken,
      body: { roleId: "rol_member" },
    })
    expect(res.status).toBe(403)
  })

  it("lets an admin change a user's role by identity", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users/usr_member/role", {
      method: "PATCH",
      token: accessToken,
      body: { roleId: "rol_admin" },
    })
    expect(res.status).toBe(200)
    const updated = (await res.json()) as {
      roleId: string
      role: { id: string; title: string; status: string }
    }
    expect(updated.roleId).toBe("rol_admin")
    expect(updated.role).toEqual({
      id: "rol_admin",
      title: "Administrator",
      status: "active",
    })
  })

  it("rejects an unknown role identity with 400", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users/usr_member/role", {
      method: "PATCH",
      token: accessToken,
      body: { roleId: "rol_missing" },
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { code: string }).code).toBe(
      "invalid_request"
    )
  })

  it("rejects assigning an inactive role with 400", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    // Demo Role 02 is seeded inactive.
    const res = await api("/api/users/usr_member/role", {
      method: "PATCH",
      token: accessToken,
      body: { roleId: "rol_demo_02" },
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { code: string }).code).toBe(
      "invalid_request"
    )
  })

  it("requires a role identity on the update request", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users/usr_member/role", {
      method: "PATCH",
      token: accessToken,
      body: { role: "admin" },
    })
    expect(res.status).toBe(400)
  })

  it("returns 404 when changing the role of a missing user", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")
    const res = await api("/api/users/usr_missing/role", {
      method: "PATCH",
      token: accessToken,
      body: { roleId: "rol_admin" },
    })
    expect(res.status).toBe(404)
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

  it("seeds exactly 60 roles, including inactive ones, for an authenticated caller", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/roles", { token: accessToken })
    expect(res.status).toBe(200)
    expect(res.headers.get("x-total-count")).toBe("60")

    const list = (await res.json()) as RoleRow[]
    expect(list).toHaveLength(60)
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

  it("restores the 60-role seed when the store resets", async () => {
    await roles.create({
      id: "rol_extra",
      title: "Extra Role",
      description: null,
      status: "active",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    })
    expect(roles.all()).toHaveLength(61)

    await resetDb()
    expect(roles.all()).toHaveLength(60)
  })

  it("paginates with _start/_end and reports the pre-pagination total", async () => {
    const { accessToken } = await login("admin@example.com", "adminpass")

    const first = await api("/api/roles?_start=0&_end=30", {
      token: accessToken,
    })
    expect(first.status).toBe(200)
    expect(first.headers.get("x-total-count")).toBe("60")
    const firstPage = (await first.json()) as RoleRow[]
    expect(firstPage).toHaveLength(30)

    const second = await api("/api/roles?_start=30&_end=60", {
      token: accessToken,
    })
    expect(second.status).toBe(200)
    expect(second.headers.get("x-total-count")).toBe("60")
    const secondPage = (await second.json()) as RoleRow[]
    expect(secondPage).toHaveLength(30)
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
    expect(ascTitles).toHaveLength(60)
    expect(ascTitles).toEqual([...ascTitles].sort((a, b) => a.localeCompare(b)))
    expect(ascTitles[0]).toBe("Administrator")
    expect(ascTitles.at(-1)).toBe("Member")

    const desc = await api("/api/roles?_sort=title&_order=desc", {
      token: accessToken,
    })
    expect(desc.status).toBe(200)
    const descTitles = ((await desc.json()) as RoleRow[]).map(
      (role) => role.title
    )
    expect(descTitles).toEqual([...ascTitles].reverse())
    expect(descTitles[0]).toBe("Member")
    expect(descTitles.at(-1)).toBe("Administrator")
  })

  it("sorts by status ascending and descending", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const asc = await api("/api/roles?_sort=status&_order=asc", {
      token: accessToken,
    })
    expect(asc.status).toBe(200)
    const ascList = (await asc.json()) as RoleRow[]
    expect(ascList).toHaveLength(60)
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

    const lower = await api("/api/roles?title_like=demo", {
      token: accessToken,
    })
    expect(lower.status).toBe(200)
    expect(lower.headers.get("x-total-count")).toBe("58")
    const lowerList = (await lower.json()) as RoleRow[]
    expect(lowerList).toHaveLength(58)
    for (const role of lowerList) {
      expect(role.title.toLowerCase()).toContain("demo")
    }

    const upper = await api("/api/roles?title_like=DEMO%20ROLE%200", {
      token: accessToken,
    })
    expect(upper.status).toBe(200)
    expect(upper.headers.get("x-total-count")).toBe("9")

    const none = await api("/api/roles?title_like=no-such-role", {
      token: accessToken,
    })
    expect(none.status).toBe(200)
    expect(none.headers.get("x-total-count")).toBe("0")
  })

  it("filters by a case-insensitive description contains match", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const res = await api("/api/roles?description_like=DESCRIPTION", {
      token: accessToken,
    })
    expect(res.status).toBe(200)
    expect(res.headers.get("x-total-count")).toBe("43")
    const list = (await res.json()) as RoleRow[]
    expect(list).toHaveLength(43)
    for (const role of list) {
      expect(role.description?.toLowerCase()).toContain("description")
    }
  })

  it("filters by an inclusive createdAt range", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const exact = await api(
      "/api/roles?createdAt_gte=2026-01-10T12:00:00.000Z&createdAt_lte=2026-01-10T12:00:00.000Z",
      { token: accessToken }
    )
    expect(exact.status).toBe(200)
    const exactList = (await exact.json()) as RoleRow[]
    expect(exactList.map((role) => role.id)).toEqual(["rol_demo_10"])

    const range = await api(
      "/api/roles?createdAt_gte=2026-01-10T12:00:00.000Z&createdAt_lte=2026-01-20T12:00:00.000Z",
      { token: accessToken }
    )
    expect(range.status).toBe(200)
    expect(range.headers.get("x-total-count")).toBe("11")
    const rangeList = (await range.json()) as RoleRow[]
    expect(rangeList).toHaveLength(11)
    for (const role of rangeList) {
      expect(Date.parse(role.createdAt)).toBeGreaterThanOrEqual(
        Date.parse("2026-01-10T12:00:00.000Z")
      )
      expect(Date.parse(role.createdAt)).toBeLessThanOrEqual(
        Date.parse("2026-01-20T12:00:00.000Z")
      )
    }
  })

  it("filters by an inclusive updatedAt range", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const exact = await api(
      "/api/roles?updatedAt_gte=2026-03-10T09:30:00.000Z&updatedAt_lte=2026-03-10T09:30:00.000Z",
      { token: accessToken }
    )
    expect(exact.status).toBe(200)
    const exactList = (await exact.json()) as RoleRow[]
    expect(exactList.map((role) => role.id)).toEqual(["rol_demo_10"])

    const range = await api(
      "/api/roles?updatedAt_gte=2026-03-10T09:30:00.000Z&updatedAt_lte=2026-03-20T09:30:00.000Z",
      { token: accessToken }
    )
    expect(range.status).toBe(200)
    expect(range.headers.get("x-total-count")).toBe("11")
  })

  it("filters by status", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const active = await api("/api/roles?status=active", {
      token: accessToken,
    })
    expect(active.status).toBe(200)
    expect(active.headers.get("x-total-count")).toBe("31")
    const activeList = (await active.json()) as RoleRow[]
    for (const role of activeList) expect(role.status).toBe("active")

    const inactive = await api("/api/roles?status=inactive", {
      token: accessToken,
    })
    expect(inactive.status).toBe(200)
    expect(inactive.headers.get("x-total-count")).toBe("29")
    const inactiveList = (await inactive.json()) as RoleRow[]
    for (const role of inactiveList) expect(role.status).toBe("inactive")

    // A repeated parameter matches any of the listed statuses (OR).
    const either = await api("/api/roles?status=active&status=inactive", {
      token: accessToken,
    })
    expect(either.status).toBe(200)
    expect(either.headers.get("x-total-count")).toBe("60")
  })

  it("ignores an empty status parameter", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")
    const res = await api("/api/roles?status=", { token: accessToken })
    expect(res.status).toBe(200)
    expect(res.headers.get("x-total-count")).toBe("60")
  })

  it("combines filters with AND semantics", async () => {
    const { accessToken } = await login("member@example.com", "memberpass")

    const titleAndStatus = await api(
      "/api/roles?title_like=demo&status=inactive",
      { token: accessToken }
    )
    expect(titleAndStatus.status).toBe(200)
    expect(titleAndStatus.headers.get("x-total-count")).toBe("29")

    const dateAndStatus = await api(
      "/api/roles?createdAt_gte=2026-01-10T12:00:00.000Z&createdAt_lte=2026-01-20T12:00:00.000Z&status=active",
      { token: accessToken }
    )
    expect(dateAndStatus.status).toBe(200)
    expect(dateAndStatus.headers.get("x-total-count")).toBe("5")

    const threeFilters = await api(
      "/api/roles?title_like=demo%20role%200&description_like=description&status=inactive",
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
    path: "/api/roles/rol_demo_01",
    body: { description: "Changed" },
  },
  {
    method: "PATCH",
    path: "/api/roles/bulk",
    body: { ids: ["rol_demo_01"], status: "active" },
  },
  {
    method: "POST",
    path: "/api/roles/bulk-delete",
    body: { ids: ["rol_demo_01"] },
  },
  { method: "DELETE", path: "/api/roles/rol_demo_01" },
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
    expect(roles.all()).toHaveLength(60)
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
      const beforeRes = await api("/api/roles/rol_demo_01", {
        token: accessToken,
      })
      const before = (await beforeRes.json()) as RoleRow
      expect(before.title).toBe("Demo Role 01")
      expect(before.status).toBe("active")

      const res = await api("/api/roles/rol_demo_01", {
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

      const stored = await api("/api/roles/rol_demo_01", {
        token: accessToken,
      })
      expect(((await stored.json()) as RoleRow).description).toBe(
        "New description"
      )
    })

    it("trims a new title and stores a blank description as null", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/roles/rol_demo_02", {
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
      const beforeRes = await api("/api/roles/rol_demo_03", {
        token: accessToken,
      })
      const before = (await beforeRes.json()) as RoleRow

      const res = await api("/api/roles/rol_demo_03", {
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
      expect(updated.id).toBe("rol_demo_03")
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
        const res = await api("/api/roles/rol_demo_04", {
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

      const own = await api("/api/roles/rol_demo_05", {
        method: "PATCH",
        token: accessToken,
        body: { title: "demo role 05" },
      })
      expect(own.status).toBe(200)

      const duplicate = await api("/api/roles/rol_demo_05", {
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

      const res = await api("/api/roles/rol_demo_07", {
        method: "DELETE",
        token: accessToken,
      })
      expect(res.status).toBe(204)

      const gone = await api("/api/roles/rol_demo_07", { token: accessToken })
      expect(gone.status).toBe(404)
      expect(roles.all()).toHaveLength(59)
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
        roleId: "rol_demo_06",
        password: "holderpass",
        createdAt: "2026-01-01T00:00:00.000Z",
      })

      const res = await api("/api/roles/rol_demo_06", {
        method: "DELETE",
        token: accessToken,
      })
      expect(res.status).toBe(409)
      expect(((await res.json()) as { code: string }).code).toBe("referenced")
      expect(
        roles.findFirst((query) => query.where({ id: "rol_demo_06" }))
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
      expect(roles.all()).toHaveLength(60)
    })
  })

  describe("bulk update", () => {
    it("updates only the supplied fields on each role and refreshes updatedAt", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const beforeRes = await api("/api/roles/rol_demo_01", {
        token: accessToken,
      })
      const before = (await beforeRes.json()) as RoleRow

      const res = await api("/api/roles/bulk", {
        method: "PATCH",
        token: accessToken,
        body: {
          ids: ["rol_demo_01", "rol_demo_02"],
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
        await api("/api/roles/rol_demo_01", { token: accessToken })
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
      const beforeRes = await api("/api/roles/rol_demo_03", {
        token: accessToken,
      })
      const before = (await beforeRes.json()) as RoleRow
      expect(before.description).not.toBeNull()

      const res = await api("/api/roles/bulk", {
        method: "PATCH",
        token: accessToken,
        body: { ids: ["rol_demo_03"], description: null },
      })
      expect(res.status).toBe(200)
      expect((await res.json()) as unknown).toEqual({
        updated: 1,
        failed: [],
      })

      const after = (await (
        await api("/api/roles/rol_demo_03", { token: accessToken })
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
          ids: ["rol_demo_01", "rol_missing", "rol_admin"],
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
        await api("/api/roles/rol_demo_01", { token: accessToken })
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
          ids: ["rol_demo_01", "rol_missing"],
          description: "d".repeat(501),
        },
      })
      expect(res.status).toBe(200)
      expect((await res.json()) as unknown).toEqual({
        updated: 0,
        failed: [
          { id: "rol_demo_01", reason: "validation" },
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
        { ids: "rol_demo_01", status: "active" },
        { ids: [1], status: "active" },
        { ids: ["rol_demo_01"] },
        { ids: ["rol_demo_01"], title: "Renamed" },
        { ids: ["rol_demo_01"], status: "archived" },
        { ids: ["rol_demo_01"], description: 42 },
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
      expect(roles.all()).toHaveLength(60)
    })
  })

  describe("bulk delete", () => {
    it("deletes every role that is not protected", async () => {
      const { accessToken } = await login("admin@example.com", "adminpass")
      const res = await api("/api/roles/bulk-delete", {
        method: "POST",
        token: accessToken,
        body: { ids: ["rol_demo_08", "rol_demo_09"] },
      })
      expect(res.status).toBe(200)
      expect((await res.json()) as unknown).toEqual({
        deleted: 2,
        failed: [],
      })
      expect(roles.all()).toHaveLength(58)
      for (const id of ["rol_demo_08", "rol_demo_09"]) {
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
        roleId: "rol_demo_11",
        password: "holderpass",
        createdAt: "2026-01-01T00:00:00.000Z",
      })

      const res = await api("/api/roles/bulk-delete", {
        method: "POST",
        token: accessToken,
        body: {
          ids: ["rol_demo_10", "rol_missing", "rol_admin", "rol_demo_11"],
        },
      })
      expect(res.status).toBe(200)
      expect((await res.json()) as unknown).toEqual({
        deleted: 1,
        failed: [
          { id: "rol_missing", reason: "not_found" },
          { id: "rol_admin", reason: "system_role" },
          { id: "rol_demo_11", reason: "referenced" },
        ],
      })
      expect(
        roles.findFirst((query) => query.where({ id: "rol_demo_10" }))
      ).toBeUndefined()
      expect(
        roles.findFirst((query) => query.where({ id: "rol_demo_11" }))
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
        { ids: "rol_demo_01" },
        { ids: [1] },
      ]) {
        const res = await api("/api/roles/bulk-delete", {
          method: "POST",
          token: accessToken,
          body,
        })
        expect([body, res.status]).toEqual([body, 400])
      }
      expect(roles.all()).toHaveLength(60)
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
      roleId: "rol_member",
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

  it("requires authentication (401) and forbids members (403)", async () => {
    const anonymous = await api("/api/tasks/import", {
      method: "POST",
      body: { dryRun: true, rows: [] },
    })
    expect(anonymous.status).toBe(401)

    const { accessToken } = await login("member@example.com", "memberpass")
    const member = await api("/api/tasks/import", {
      method: "POST",
      token: accessToken,
      body: { dryRun: true, rows: [{ line: 2, title: "Not allowed" }] },
    })
    expect(member.status).toBe(403)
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
      role: { id: string; title: string; status: string }
    }
    expect(profile).toMatchObject({
      id: "usr_member",
      name: "Mia Member",
      email: "member@example.com",
      roleId: "rol_member",
      role: { id: "rol_member", title: "Member", status: "active" },
    })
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
