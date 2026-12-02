import { beforeEach, describe, expect, it } from "vitest"

import { signToken } from "../src/auth"
import { pages, resetDb } from "../src/collections"
import { requireEndpoint } from "../src/page-endpoint-access"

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

beforeEach(async () => {
  await resetDb()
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
