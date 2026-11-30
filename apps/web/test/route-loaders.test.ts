import { beforeEach, describe, expect, it, vi } from "vitest"

const loads = vi.hoisted(() => ({
  login: 0,
  register: 0,
  dashboard: 0,
  tasks: 0,
  users: 0,
  settings: 0,
  profile: 0,
}))

const ensureMockWorker = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("@/utils/mock-worker", () => ({ ensureMockWorker }))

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
vi.mock("@/routes/dashboard", () => {
  loads.dashboard += 1
  return { DashboardPage: page() }
})
vi.mock("@/routes/tasks", () => {
  loads.tasks += 1
  return { TasksPage: page() }
})
vi.mock("@/routes/users", () => {
  loads.users += 1
  return { UsersPage: page() }
})
vi.mock("@/routes/settings", () => {
  loads.settings += 1
  return { SettingsPage: page() }
})
vi.mock("@/routes/profile", () => {
  loads.profile += 1
  return { ProfilePage: page() }
})

import { prefetchRoute, routeLoaders } from "@/routes/route-loaders"

describe("route loaders", () => {
  beforeEach(() => {
    ensureMockWorker.mockClear()
  })

  it("does not import a route module merely by importing the loader map", () => {
    expect(loads).toEqual({
      login: 0,
      register: 0,
      dashboard: 0,
      tasks: 0,
      users: 0,
      settings: 0,
      profile: 0,
    })
    expect(ensureMockWorker).not.toHaveBeenCalled()
  })

  it("loads only the prefetched route", async () => {
    await prefetchRoute("/tasks")

    expect(loads.tasks).toBe(1)
    expect(loads.users).toBe(0)
    expect(loads.settings).toBe(0)
    expect(loads.dashboard).toBe(0)
    expect(loads.login).toBe(0)
    expect(loads.register).toBe(0)
    expect(loads.profile).toBe(0)
  })

  it("prefetches the profile route chunk", async () => {
    await prefetchRoute("/profile")

    expect(loads.profile).toBe(1)

    const module = await routeLoaders["/profile"]()
    expect(typeof module.default).toBe("function")
  })

  it("leaves worker startup to the first /api request, not route loading", async () => {
    await prefetchRoute("/tasks")
    await routeLoaders["/tasks"]()
    await prefetchRoute("/login")

    expect(ensureMockWorker).not.toHaveBeenCalled()
  })

  it("wraps each named route export as the default component lazy expects", async () => {
    const tasks = await routeLoaders["/tasks"]()
    const settings = await routeLoaders["/settings"]()

    expect(typeof tasks.default).toBe("function")
    expect(typeof settings.default).toBe("function")
  })

  it("ignores paths that have no route chunk", async () => {
    await expect(prefetchRoute("/dashboard/unknown")).resolves.toBeUndefined()
    await expect(prefetchRoute("toString")).resolves.toBeUndefined()
  })

  it("resolves a legacy path without loading a chunk", async () => {
    const before = { ...loads }

    await expect(prefetchRoute("/dashboard/tasks")).resolves.toBeUndefined()
    expect(loads).toEqual(before)
  })
})
