// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PublicUser } from "@workspace/api/service"

const { login, googleLogin, register, forgotPassword, resetPassword } =
  vi.hoisted(() => ({
    login: vi.fn(),
    googleLogin: vi.fn(),
    register: vi.fn(),
    forgotPassword: vi.fn(),
    resetPassword: vi.fn(),
  }))

vi.mock("@/utils/auth-client", () => ({
  login,
  googleLogin,
  register,
  forgotPassword,
  resetPassword,
}))

import {
  authProvider,
  getAuthToken,
  getAuthUser,
  resetAuthState,
  updateSessionUser,
} from "@/providers/auth-provider"

beforeEach(() => {
  vi.clearAllMocks()
  resetAuthState()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function profileUser(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    id: "usr_1",
    name: "Ada Admin",
    email: "admin@example.com",
    roles: [
      { id: "rol_admin", title: "Administrator", status: "active" },
      { id: "rol_member", title: "Member", status: "active" },
    ],
    hasPassword: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    createdBy: null,
    updatedBy: null,
    ...overrides,
  }
}

function authBody(overrides: Record<string, unknown> = {}) {
  return {
    accessToken: "mock.access",
    refreshToken: "mock.refresh",
    user: {
      id: "usr_1",
      name: "Ada Admin",
      email: "admin@example.com",
      // Sorted by title, as the API projects them.
      roles: [
        { id: "rol_admin", title: "Administrator", status: "active" },
        { id: "rol_member", title: "Member", status: "active" },
      ],
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    ...overrides,
  }
}

describe("authProvider", () => {
  it("login stores the access token in memory and redirects to the dashboard", async () => {
    login.mockResolvedValue({ status: 200, body: authBody() })

    const result = await authProvider.login({
      email: "admin@example.com",
      password: "adminpass",
    })

    expect(login).toHaveBeenCalledWith("admin@example.com", "adminpass")
    expect(result.success).toBe(true)
    expect(result.redirectTo).toBe("/dashboard")
    expect(getAuthToken()).toBe("mock.access")
    expect(getAuthUser()?.roles.map((role) => role.id)).toEqual([
      "rol_admin",
      "rol_member",
    ])
    expect(getAuthUser()).not.toHaveProperty("roleId")
  })

  it("getPermissions returns the Role id array, not a scalar", async () => {
    login.mockResolvedValue({ status: 200, body: authBody() })
    await authProvider.login({ email: "a@b.c", password: "x" })

    await expect(authProvider.getPermissions?.()).resolves.toEqual([
      "rol_admin",
      "rol_member",
    ])
  })

  it("getPermissions returns null without a session", async () => {
    await expect(authProvider.getPermissions?.()).resolves.toBeNull()
  })

  it("login surfaces invalid credentials as an error", async () => {
    login.mockResolvedValue({
      status: 401,
      body: {
        code: "invalid_credentials",
        message: "Incorrect email or password.",
      },
    })

    const result = await authProvider.login({
      email: "admin@example.com",
      password: "wrong",
    })

    expect(result.success).toBe(false)
    expect(result.error).toBeInstanceOf(Error)
    expect(getAuthToken()).toBeNull()
  })

  it("login with an idToken calls the Google transport and stores the session", async () => {
    googleLogin.mockResolvedValue({
      status: 200,
      body: authBody({
        user: {
          id: "usr_google",
          name: "Grace Google",
          email: "google@example.com",
          roles: [{ id: "rol_member", title: "Member", status: "active" }],
          hasPassword: false,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
          createdBy: null,
          updatedBy: null,
        },
      }),
    })

    const result = await authProvider.login({ idToken: "mock.google.token" })

    expect(googleLogin).toHaveBeenCalledWith("mock.google.token")
    expect(login).not.toHaveBeenCalled()
    expect(result.success).toBe(true)
    expect(result.redirectTo).toBe("/dashboard")
    expect(getAuthToken()).toBe("mock.access")
    expect(getAuthUser()?.email).toBe("google@example.com")
    expect(getAuthUser()?.roles).toEqual([
      { id: "rol_member", title: "Member", status: "active" },
    ])
  })

  it("login with an idToken maps email_taken to a translated password message", async () => {
    googleLogin.mockResolvedValue({
      status: 409,
      body: {
        code: "email_taken",
        message: "An account with this email already exists.",
      },
    })

    const result = await authProvider.login({ idToken: "mock.google.token" })

    expect(result.success).toBe(false)
    expect(result.error).toBeInstanceOf(Error)
    expect(result.error?.message).toBe(
      "This email already has an account. Sign in with your password instead."
    )
    expect((result.error as Error & { code?: string })?.code).toBe(
      "email_taken"
    )
    expect(getAuthToken()).toBeNull()
    expect(getAuthUser()).toBeNull()
  })

  it("login with an idToken maps invalid_google_token to a generic failure", async () => {
    googleLogin.mockResolvedValue({
      status: 401,
      body: {
        code: "invalid_google_token",
        message: "The Google ID token is invalid or has expired.",
      },
    })

    const result = await authProvider.login({ idToken: "bad.token" })

    expect(result.success).toBe(false)
    expect(result.error?.message).toBe(
      "Google sign-in failed. Please try again."
    )
    expect((result.error as Error & { code?: string })?.code).toBe(
      "invalid_google_token"
    )
    expect(getAuthToken()).toBeNull()
    expect(getAuthUser()).toBeNull()
  })

  it("logout clears the in-memory session and redirects to login", async () => {
    login.mockResolvedValue({ status: 200, body: authBody() })
    await authProvider.login({ email: "a@b.c", password: "x" })

    const result = await authProvider.logout(undefined)

    expect(result.success).toBe(true)
    expect(result.redirectTo).toBe("/login")
    expect(getAuthToken()).toBeNull()
    expect(getAuthUser()).toBeNull()
  })

  it("check resolves authenticated when a user is in memory", async () => {
    login.mockResolvedValue({ status: 200, body: authBody() })
    await authProvider.login({ email: "a@b.c", password: "x" })

    const result = await authProvider.check()

    expect(result.authenticated).toBe(true)
    expect(getAuthUser()?.roles.map((role) => role.id)).toEqual([
      "rol_admin",
      "rol_member",
    ])
    expect(getAuthToken()).toBe("mock.access")
  })

  it("check resolves unauthenticated and clears memory without a user", async () => {
    const result = await authProvider.check()

    expect(result.authenticated).toBe(false)
    expect(result.redirectTo).toBe("/login")
    expect(getAuthToken()).toBeNull()
    expect(getAuthUser()).toBeNull()
  })

  it("getIdentity returns the current user from memory", async () => {
    login.mockResolvedValue({ status: 200, body: authBody() })
    await authProvider.login({ email: "a@b.c", password: "x" })

    const identity = await authProvider.getIdentity?.()

    expect(identity).toMatchObject({
      id: "usr_1",
      roles: [
        { id: "rol_admin", title: "Administrator", status: "active" },
        { id: "rol_member", title: "Member", status: "active" },
      ],
    })
    expect(identity).not.toHaveProperty("roleId")
  })

  it("updateSessionUser replaces the cached user with a fresh object", async () => {
    login.mockResolvedValue({ status: 200, body: authBody() })
    await authProvider.login({ email: "a@b.c", password: "x" })
    const before = getAuthUser()

    updateSessionUser(profileUser({ name: "Ada Renamed" }))

    const after = getAuthUser()
    expect(after).not.toBe(before)
    expect(after?.name).toBe("Ada Renamed")
    expect(after?.roles.map((role) => role.id)).toEqual([
      "rol_admin",
      "rol_member",
    ])
  })

  it("updateSessionUser rewrites the persisted session but keeps the token", async () => {
    login.mockResolvedValue({ status: 200, body: authBody() })
    await authProvider.login({ email: "a@b.c", password: "x" })

    updateSessionUser(profileUser({ name: "Ada Renamed" }))

    expect(getAuthToken()).toBe("mock.access")
    const persisted = JSON.parse(
      sessionStorage.getItem("auth.session") ?? "null"
    ) as { token: string; user: { name: string } }
    expect(persisted.token).toBe("mock.access")
    expect(persisted.user.name).toBe("Ada Renamed")
    expect(
      (persisted.user as unknown as { roles: Array<{ id: string }> }).roles.map(
        (role) => role.id
      )
    ).toEqual(["rol_admin", "rol_member"])
  })

  it("rejects a session persisted in the old scalar Role shape", async () => {
    sessionStorage.setItem(
      "auth.session",
      JSON.stringify({
        token: "old.token",
        user: {
          id: "usr_1",
          name: "Ada Admin",
          email: "admin@example.com",
          roleId: "rol_admin",
          role: {
            id: "rol_admin",
            title: "Administrator",
            status: "active",
          },
        },
      })
    )

    vi.resetModules()
    const fresh = await import("@/providers/auth-provider")

    expect(fresh.getAuthToken()).toBeNull()
    expect(fresh.getAuthUser()).toBeNull()
  })

  it("accepts a session persisted with the Role array shape", async () => {
    const user = {
      id: "usr_1",
      name: "Ada Admin",
      email: "admin@example.com",
      roles: [
        { id: "rol_admin", title: "Administrator", status: "active" },
        { id: "rol_member", title: "Member", status: "active" },
      ],
    }
    sessionStorage.setItem(
      "auth.session",
      JSON.stringify({ token: "persisted.access", user })
    )

    vi.resetModules()
    const fresh = await import("@/providers/auth-provider")

    expect(fresh.getAuthToken()).toBe("persisted.access")
    expect(fresh.getAuthUser()).toEqual(user)
  })

  it("logout still clears everything after updateSessionUser", async () => {
    login.mockResolvedValue({ status: 200, body: authBody() })
    await authProvider.login({ email: "a@b.c", password: "x" })
    updateSessionUser(profileUser({ name: "Ada Renamed" }))

    await authProvider.logout(undefined)

    expect(getAuthToken()).toBeNull()
    expect(getAuthUser()).toBeNull()
    expect(sessionStorage.getItem("auth.session")).toBeNull()
  })

  it("register creates an account and stores the session", async () => {
    register.mockResolvedValue({
      status: 201,
      body: authBody({
        user: {
          id: "usr_2",
          name: "New User",
          email: "new@example.com",
          roles: [{ id: "rol_member", title: "Member", status: "active" }],
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      }),
    })

    const result = await authProvider.register?.({
      name: "New User",
      email: "new@example.com",
      password: "secret",
    })

    expect(register).toHaveBeenCalledWith(
      "New User",
      "new@example.com",
      "secret"
    )
    expect(result?.success).toBe(true)
    expect(result?.redirectTo).toBe("/dashboard")
    expect(getAuthUser()?.roles.map((role) => role.id)).toEqual(["rol_member"])
  })

  it("forgotPassword maps a 202 to success without starting a session", async () => {
    forgotPassword.mockResolvedValue({ status: 202, body: null })

    const result = await authProvider.forgotPassword?.({
      email: "admin@example.com",
    })

    expect(forgotPassword).toHaveBeenCalledWith("admin@example.com")
    expect(result?.success).toBe(true)
    expect(getAuthToken()).toBeNull()
    expect(getAuthUser()).toBeNull()
  })

  it("forgotPassword surfaces a validation failure as an error", async () => {
    forgotPassword.mockResolvedValue({
      status: 400,
      body: {
        code: "validation_error",
        message: "A valid email address is required.",
      },
    })

    const result = await authProvider.forgotPassword?.({ email: "bad" })

    expect(result?.success).toBe(false)
    expect(result?.error).toBeInstanceOf(Error)
    expect(result?.error?.message).toBe("A valid email address is required.")
    expect(getAuthToken()).toBeNull()
  })

  it("forgotPassword surfaces a transport failure without altering the session", async () => {
    login.mockResolvedValue({ status: 200, body: authBody() })
    await authProvider.login({ email: "a@b.c", password: "x" })

    forgotPassword.mockResolvedValue({
      status: 502,
      body: { code: "upstream_error", message: "Auth API is unreachable." },
    })

    const result = await authProvider.forgotPassword?.({
      email: "admin@example.com",
    })

    expect(result?.success).toBe(false)
    expect(result?.error).toBeInstanceOf(Error)
    expect(getAuthToken()).toBe("mock.access")
    expect(getAuthUser()?.id).toBe("usr_1")
  })

  it("updatePassword maps a 204 to success and clears the in-memory and persisted session", async () => {
    login.mockResolvedValue({ status: 200, body: authBody() })
    await authProvider.login({ email: "a@b.c", password: "x" })
    expect(getAuthToken()).toBe("mock.access")
    expect(sessionStorage.getItem("auth.session")).not.toBeNull()

    resetPassword.mockResolvedValue({ status: 204, body: null })

    const result = await authProvider.updatePassword?.({
      token: "reset-token",
      newPassword: "brand-new-pass",
    })

    expect(resetPassword).toHaveBeenCalledWith("reset-token", "brand-new-pass")
    expect(result?.success).toBe(true)
    expect(getAuthToken()).toBeNull()
    expect(getAuthUser()).toBeNull()
    expect(sessionStorage.getItem("auth.session")).toBeNull()
  })

  it("updatePassword surfaces invalid_token without altering the session", async () => {
    login.mockResolvedValue({ status: 200, body: authBody() })
    await authProvider.login({ email: "a@b.c", password: "x" })

    resetPassword.mockResolvedValue({
      status: 400,
      body: {
        code: "invalid_token",
        message: "This reset link is invalid or has expired.",
      },
    })

    const result = await authProvider.updatePassword?.({
      token: "stale-token",
      newPassword: "brand-new-pass",
    })

    expect(result?.success).toBe(false)
    expect(result?.error).toBeInstanceOf(Error)
    expect(result?.error?.message).toBe(
      "This reset link is invalid or has expired."
    )
    expect((result?.error as Error & { code?: string })?.code).toBe(
      "invalid_token"
    )
    expect(getAuthToken()).toBe("mock.access")
    expect(getAuthUser()?.id).toBe("usr_1")
    expect(sessionStorage.getItem("auth.session")).not.toBeNull()
  })

  it("updatePassword keeps the API code and message for a rejected password", async () => {
    resetPassword.mockResolvedValue({
      status: 400,
      body: {
        code: "validation_error",
        message: "Password must be at least 8 characters.",
      },
    })

    const result = await authProvider.updatePassword?.({
      token: "fresh-token",
      newPassword: "short",
    })

    expect(result?.success).toBe(false)
    expect(result?.error?.message).toBe(
      "Password must be at least 8 characters."
    )
    expect((result?.error as Error & { code?: string })?.code).toBe(
      "validation_error"
    )
  })
})
