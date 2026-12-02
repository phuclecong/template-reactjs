import { beforeEach, describe, expect, it, vi } from "vitest"
import type { components } from "@workspace/api/contract"
import type { PageId } from "@workspace/api/page-access"

vi.mock("@/providers/auth-provider", () => ({ ensureAuthUser: vi.fn() }))

import { ensureAuthUser } from "@/providers/auth-provider"
import { accessControlProvider } from "@/providers/access-control-provider"
import { setPageAccessSnapshot } from "@/providers/page-access-store"

type PageSummary = components["schemas"]["PageSummary"]

const ensureAuthUserMock = vi.mocked(ensureAuthUser)

function user(roleIds: string[]) {
  return {
    id: "usr_test",
    name: "Test User",
    email: "test@example.com",
    roles: roleIds.map((id) => ({
      id,
      title: id,
      status: "active" as const,
    })),
  }
}

function summary(id: PageId, access: PageSummary["access"]): PageSummary {
  return {
    id,
    system: false,
    status: "published",
    title: { en: id },
    description: null,
    icon: "settings",
    section: null,
    order: 0,
    isHome: false,
    access,
    settings: null,
  }
}

const NO_ACCESS = { view: false, edit: false, administer: false }
const VIEW = { view: true, edit: false, administer: false }
const EDIT = { view: true, edit: true, administer: false }

/** The seeded public Tasks Page gives every non-Administrator Edit. */
function seededPages(): PageSummary[] {
  return [
    summary("dashboard", EDIT),
    summary("tasks", EDIT),
    summary("users", VIEW),
    summary("roles", VIEW),
    summary("settings", EDIT),
  ]
}

function can(resource: string, action: string) {
  return accessControlProvider.can!({ resource, action })
}

beforeEach(() => {
  vi.clearAllMocks()
  setPageAccessSnapshot(null)
})

describe("accessControlProvider", () => {
  it("denies everything when unauthenticated", async () => {
    ensureAuthUserMock.mockResolvedValue(null)

    await expect(can("tasks", "list")).resolves.toEqual({ can: false })
    await expect(can("tasks", "import")).resolves.toEqual({ can: false })
  })

  it("grants an Administrator full access without a snapshot", async () => {
    ensureAuthUserMock.mockResolvedValue(user(["rol_admin"]))

    await expect(can("tasks", "import")).resolves.toEqual({ can: true })
    await expect(can("pages", "list")).resolves.toEqual({ can: true })
  })

  it("derives Administrator capability from holding admin among several Roles", async () => {
    ensureAuthUserMock.mockResolvedValue(
      user(["rol_member", "rol_manager", "rol_admin"])
    )

    await expect(can("tasks", "import")).resolves.toEqual({ can: true })
  })

  it("fails closed while the snapshot has not resolved", async () => {
    ensureAuthUserMock.mockResolvedValue(user(["rol_member"]))

    await expect(can("tasks", "list")).resolves.toEqual({ can: false })
  })

  it("allows a member to list and import tasks under the seeded public Tasks Page", async () => {
    ensureAuthUserMock.mockResolvedValue(user(["rol_member"]))
    setPageAccessSnapshot(seededPages())

    await expect(can("tasks", "list")).resolves.toEqual({ can: true })
    await expect(can("tasks", "import")).resolves.toEqual({ can: true })
    await expect(can("tasks", "create")).resolves.toEqual({ can: true })
    await expect(can("tasks", "export")).resolves.toEqual({ can: true })
  })

  it("maps a private View permission to read-only and a private Edit to writes", async () => {
    ensureAuthUserMock.mockResolvedValue(user(["rol_member"]))
    setPageAccessSnapshot([
      summary("dashboard", EDIT),
      summary("tasks", VIEW),
      summary("users", NO_ACCESS),
      summary("roles", VIEW),
      summary("settings", EDIT),
    ])

    await expect(can("tasks", "list")).resolves.toEqual({ can: true })
    await expect(can("tasks", "export")).resolves.toEqual({ can: true })
    await expect(can("tasks", "create")).resolves.toEqual({ can: false })
    await expect(can("tasks", "import")).resolves.toEqual({ can: false })
    await expect(can("users", "list")).resolves.toEqual({ can: false })
    await expect(can("users", "delete")).resolves.toEqual({ can: false })
    await expect(can("roles", "list")).resolves.toEqual({ can: true })
    await expect(can("roles", "create")).resolves.toEqual({ can: false })
  })

  it("grants writes under a private Edit permission", async () => {
    ensureAuthUserMock.mockResolvedValue(user(["rol_member"]))
    setPageAccessSnapshot([
      summary("dashboard", EDIT),
      summary("tasks", EDIT),
      summary("users", VIEW),
      summary("roles", VIEW),
      summary("settings", EDIT),
    ])

    await expect(can("tasks", "edit")).resolves.toEqual({ can: true })
    await expect(can("tasks", "delete")).resolves.toEqual({ can: true })
    await expect(can("tasks", "bulk")).resolves.toEqual({ can: true })
    await expect(can("tasks", "import")).resolves.toEqual({ can: true })
  })

  it("denies unknown resources and the Administrator-only pages resource", async () => {
    ensureAuthUserMock.mockResolvedValue(user(["rol_member"]))
    setPageAccessSnapshot(seededPages())

    await expect(can("unknown", "list")).resolves.toEqual({ can: false })
    await expect(can("pages", "list")).resolves.toEqual({ can: false })
    // The Dashboard no longer gates anything through `useCan`, so it is not a
    // governed resource; the catch-all Page route handles its access.
    await expect(can("dashboard", "list")).resolves.toEqual({ can: false })
    await expect(can("tasks", "unknown-action")).resolves.toEqual({
      can: false,
    })
  })
})
