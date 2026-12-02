import { beforeEach, describe, expect, it, vi } from "vitest"

const loads = vi.hoisted(() => ({
  login: 0,
  register: 0,
  profile: 0,
  pages: 0,
}))

// The five governed Pages no longer have static route modules: a link warms
// the Page directory's lazy component instead.
const pageComponents = vi.hoisted(() => ({
  present: new Set(["dashboard", "tasks", "users", "roles", "settings"]),
  load: vi.fn(async () => ({ default: () => null })),
}))

const ensureMockWorker = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("@/utils/mock-worker", () => ({ ensureMockWorker }))

vi.mock("@/pages/page-components", () => ({
  hasPageComponent: (slug: string) => pageComponents.present.has(slug),
  loadPageComponent: pageComponents.load,
}))

function page() {
  return () => null
}

vi.mock("@/routes/login", () => {
  loads.login += 1
  return { LoginPage: page() }
})
vi.mock("@/routes/register", () => {
  loads.register += 1
  return { RegisterPage: page() }
})
vi.mock("@/routes/pages", () => {
  loads.pages += 1
  return { PagesPage: page() }
})
vi.mock("@/routes/profile", () => {
  loads.profile += 1
  return { ProfilePage: page() }
})

import { prefetchRoute, routeLoaders } from "@/routes/route-loaders"

describe("route loaders", () => {
  beforeEach(() => {
    ensureMockWorker.mockClear()
    pageComponents.load.mockClear()
  })

  it("does not import a route module merely by importing the loader map", () => {
    expect(loads).toEqual({ login: 0, register: 0, profile: 0, pages: 0 })
    expect(pageComponents.load).not.toHaveBeenCalled()
    expect(ensureMockWorker).not.toHaveBeenCalled()
  })

  it("loads only the prefetched static route", async () => {
    await prefetchRoute("/profile")

    expect(loads.profile).toBe(1)
    expect(loads.login).toBe(0)
    expect(loads.register).toBe(0)
    expect(loads.pages).toBe(0)
    expect(pageComponents.load).not.toHaveBeenCalled()
  })

  it("wraps each named static route export as the default component lazy expects", async () => {
    const profile = await routeLoaders["/profile"]()

    expect(typeof profile.default).toBe("function")
  })

  it("warms the exact Page component for a dynamic slug", async () => {
    await prefetchRoute("/tasks")
    await prefetchRoute("/tasks/123")
    await prefetchRoute("/settings?tab=theme")

    expect(pageComponents.load).toHaveBeenNthCalledWith(1, "tasks")
    expect(pageComponents.load).toHaveBeenNthCalledWith(2, "tasks")
    expect(pageComponents.load).toHaveBeenNthCalledWith(3, "settings")
  })

  it("does not load a Page component for a static route or an unknown slug", async () => {
    await prefetchRoute("/pages")
    await prefetchRoute("/login")
    await prefetchRoute("/unknown")
    await prefetchRoute("toString")

    expect(pageComponents.load).not.toHaveBeenCalled()
  })

  it("leaves worker startup to the first /api request, not route loading", async () => {
    await prefetchRoute("/tasks")
    await routeLoaders["/profile"]()
    await prefetchRoute("/login")

    expect(ensureMockWorker).not.toHaveBeenCalled()
  })

  it("swallows a failed optimistic Page import", async () => {
    pageComponents.load.mockRejectedValueOnce(new Error("offline"))

    await expect(prefetchRoute("/tasks")).resolves.toBeUndefined()
  })
})
