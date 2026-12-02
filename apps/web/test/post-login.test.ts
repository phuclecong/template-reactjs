import { afterEach, describe, expect, it, vi } from "vitest"

const ensureMockWorker = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("@/utils/mock-worker", () => ({ ensureMockWorker }))
vi.mock("@/providers/auth-provider", () => ({
  getAuthToken: () => "mock.access.token",
}))

import { resolvePostLoginPath } from "@/utils/post-login"

type Summary = {
  id: string
  status: "draft" | "published"
  isHome: boolean
  order: number
  access: { view: boolean }
}

function page(id: string, overrides: Partial<Summary> = {}): Summary {
  return {
    id,
    status: "published",
    isHome: false,
    order: 0,
    access: { view: true },
    ...overrides,
  }
}

function stubPages(pages: Summary[] | null, ok = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok,
      json: async () => pages,
    }))
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  ensureMockWorker.mockClear()
})

describe("resolvePostLoginPath", () => {
  it("honors an explicit non-default redirect without resolving home", async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal("fetch", fetchSpy)

    await expect(resolvePostLoginPath("/profile")).resolves.toBe("/profile")
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("returns the DB Home Page slug", async () => {
    stubPages([
      page("dashboard", { isHome: true, order: 0 }),
      page("tasks", { order: 1 }),
    ])

    await expect(resolvePostLoginPath("/dashboard")).resolves.toBe(
      "/dashboard"
    )
  })

  it("falls back to the first accessible published Page", async () => {
    stubPages([
      page("dashboard", { isHome: true, order: 0, access: { view: false } }),
      page("tasks", { order: 1 }),
      page("users", { order: 2 }),
    ])

    await expect(resolvePostLoginPath("/dashboard")).resolves.toBe("/tasks")
  })

  it("returns `/` when no Page is accessible", async () => {
    stubPages([
      page("dashboard", { isHome: true, access: { view: false } }),
      page("tasks", { access: { view: false } }),
    ])

    await expect(resolvePostLoginPath("/dashboard")).resolves.toBe("/")
  })

  it("returns `/` when the Pages request fails so the route home rule runs", async () => {
    stubPages(null, false)

    await expect(resolvePostLoginPath("/dashboard")).resolves.toBe("/")
  })
})
