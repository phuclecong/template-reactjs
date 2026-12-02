import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { signToken } from "../src/auth"
import { pages, resetDb, users } from "../src/collections"
import {
  endpointAllows,
  requireEndpoint,
  resetOrphanManifestWarnings,
} from "../src/page-endpoint-access"

const BASE_URL = "http://localhost"

function request(path: string, token?: string): Request {
  const headers = new Headers()
  if (token) headers.set("authorization", `Bearer ${token}`)
  return new Request(`${BASE_URL}${path}`, { headers })
}

function memberToken(): string {
  return signToken({
    sub: "usr_member",
    roleIds: ["rol_member"],
    type: "access",
  })
}

function adminToken(): string {
  return signToken({
    sub: "usr_admin",
    roleIds: ["rol_admin"],
    type: "access",
  })
}

function endpoint(path: string, method = "GET") {
  return { method, path }
}

function seededUser(id: string) {
  const user = users.findFirst((query) => query.where({ id }))
  if (!user) throw new Error(`${id} User seed missing`)
  return user
}

function findPage(id: string) {
  const page = pages.findFirst((query) => query.where({ id }))
  if (!page) throw new Error(`${id} Page seed missing`)
  return page
}

async function setPageAccess(
  id: string,
  accessMode: "public" | "private",
  permissions: Array<{
    type: "role" | "user"
    id: string
    level: "view" | "edit"
  }> = []
): Promise<void> {
  await pages.update(findPage(id), {
    data(draft) {
      draft.accessMode = accessMode
      draft.permissions = permissions
    },
    strict: true,
  })
}

function deletePage(id: string): void {
  pages.delete(findPage(id))
}

beforeEach(async () => {
  await resetDb()
  resetOrphanManifestWarnings()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe("requireEndpoint", () => {
  it("returns 401 without a session", () => {
    const guard = requireEndpoint(
      request("/api/tasks"),
      endpoint("/api/tasks"),
      "view"
    )
    expect("response" in guard).toBe(true)
    if ("response" in guard) expect(guard.response.status).toBe(401)
  })

  it("returns the actor when a matching claim's Page grants the level", () => {
    // Tasks is public and the manifest claims GET /api/tasks at view.
    const guard = requireEndpoint(
      request("/api/tasks", memberToken()),
      endpoint("/api/tasks"),
      "view"
    )
    expect("actor" in guard).toBe(true)
    if ("actor" in guard) expect(guard.actor.id).toBe("usr_member")
  })

  it("matches parameter segments, query strings, and trailing slashes", () => {
    const guard = requireEndpoint(
      request("/api/tasks/tsk_001/?q=author", memberToken()),
      endpoint("/api/tasks/tsk_001", "PATCH"),
      "edit"
    )
    // The path is matched as a wildcard; the method must still match a claim.
    expect("actor" in guard).toBe(true)
  })

  it("returns 403 when no claim matches the endpoint", () => {
    const guard = requireEndpoint(
      request("/api/roles", memberToken()),
      endpoint("/api/roles"),
      "view"
    )
    expect("response" in guard).toBe(true)
    if ("response" in guard) expect(guard.response.status).toBe(403)
  })

  it("returns 403 when the Claim's Page no longer exists (fail closed)", async () => {
    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    if (!tasksPage) throw new Error("tasks Page seed missing")
    pages.delete(tasksPage)

    const guard = requireEndpoint(
      request("/api/tasks", memberToken()),
      endpoint("/api/tasks"),
      "view"
    )
    expect("response" in guard).toBe(true)
    if ("response" in guard) expect(guard.response.status).toBe(403)
  })

  it("applies the Page's effective access level, not just the claim", async () => {
    const tasksPage = pages.findFirst((query) => query.where({ id: "tasks" }))
    if (!tasksPage) throw new Error("tasks Page seed missing")
    await pages.update(tasksPage, {
      data(draft) {
        draft.accessMode = "private"
        draft.permissions = [{ type: "role", id: "rol_member", level: "view" }]
      },
      strict: true,
    })

    const token = memberToken()
    expect(
      "actor" in
        requireEndpoint(
          request("/api/tasks", token),
          endpoint("/api/tasks"),
          "view"
        )
    ).toBe(true)
    expect(
      "response" in
        requireEndpoint(
          request("/api/tasks/tsk_001", token),
          endpoint("/api/tasks/tsk_001", "PATCH"),
          "edit"
        )
    ).toBe(true)
  })

  it("lets an Administrator through a matching claim", () => {
    const guard = requireEndpoint(
      request("/api/tasks", adminToken()),
      endpoint("/api/tasks"),
      "view"
    )
    expect("actor" in guard).toBe(true)
  })
})

describe("orphan manifest claims", () => {
  it("warns once per slug in development and fails closed", () => {
    // The Dashboard claims stay in the generated artifact after its Page
    // definition is deleted: the database is authoritative for existence.
    deletePage("dashboard")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})

    const token = memberToken()
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const guard = requireEndpoint(
        request("/api/dashboard/summary", token),
        endpoint("/api/dashboard/summary"),
        "view"
      )
      expect("response" in guard).toBe(true)
      if ("response" in guard) expect(guard.response.status).toBe(403)
    }

    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain("dashboard")
  })

  it("stays silent in production builds", () => {
    vi.stubEnv("NODE_ENV", "production")
    deletePage("dashboard")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})

    const guard = requireEndpoint(
      request("/api/dashboard/summary", memberToken()),
      endpoint("/api/dashboard/summary"),
      "view"
    )
    expect("response" in guard).toBe(true)
    expect(warn).not.toHaveBeenCalled()
  })
})

/**
 * The Live channel is served by the browser-only `sse` transport, so Node
 * cannot issue a real request. These tests exercise the same resolver decision
 * the live handler uses: a matching claim whose Page grants view.
 */
describe("shared endpoint claims", () => {
  it("opens the Live channel through Tasks view alone", async () => {
    await setPageAccess("tasks", "public")
    expect(
      endpointAllows(seededUser("usr_member"), endpoint("/api/events"), "view")
    ).toBe(true)
  })

  it("opens the Live channel through Dashboard view alone", async () => {
    await setPageAccess("tasks", "private")
    expect(
      endpointAllows(seededUser("usr_member"), endpoint("/api/events"), "view")
    ).toBe(true)
  })

  it("denies the Live channel when neither Page grants view", async () => {
    await setPageAccess("tasks", "private")
    await setPageAccess("dashboard", "private")
    expect(
      endpointAllows(seededUser("usr_member"), endpoint("/api/events"), "view")
    ).toBe(false)
  })

  it("fails the Live channel closed when both definitions are deleted, even for an Administrator", () => {
    deletePage("tasks")
    deletePage("dashboard")
    expect(
      endpointAllows(seededUser("usr_admin"), endpoint("/api/events"), "view")
    ).toBe(false)
  })

  it("returns 401 for the Live channel without a session", () => {
    const guard = requireEndpoint(
      request("/api/events"),
      endpoint("/api/events"),
      "view"
    )
    expect("response" in guard).toBe(true)
    if ("response" in guard) expect(guard.response.status).toBe(401)
  })

  it("grants the User catalogue through the Tasks claim", () => {
    expect(
      endpointAllows(seededUser("usr_member"), endpoint("/api/users"), "view")
    ).toBe(true)
  })
})
