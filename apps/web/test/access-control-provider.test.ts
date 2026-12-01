import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/providers/auth-provider", () => ({ ensureAuthUser: vi.fn() }))

import { ensureAuthUser } from "@/providers/auth-provider"
import { accessControlProvider } from "@/providers/access-control-provider"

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

function can(resource: string, action: string) {
  return accessControlProvider.can!({ resource, action })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe("accessControlProvider: tasks import", () => {
  it("allows an Administrator to import tasks", async () => {
    ensureAuthUserMock.mockResolvedValue(user(["rol_admin"]))

    await expect(can("tasks", "import")).resolves.toEqual({ can: true })
  })

  it("derives Administrator capability from holding admin among several Roles", async () => {
    ensureAuthUserMock.mockResolvedValue(
      user(["rol_member", "rol_manager", "rol_admin"])
    )

    await expect(can("tasks", "import")).resolves.toEqual({ can: true })
  })

  it("denies a member importing tasks", async () => {
    ensureAuthUserMock.mockResolvedValue(user(["rol_member"]))

    await expect(can("tasks", "import")).resolves.toEqual({ can: false })
  })

  it("does not escalate a multi-Role non-administrator", async () => {
    ensureAuthUserMock.mockResolvedValue(
      user(["rol_member", "rol_manager"])
    )

    await expect(can("tasks", "import")).resolves.toEqual({ can: false })
  })

  it("still allows a member to list tasks", async () => {
    ensureAuthUserMock.mockResolvedValue(user(["rol_member"]))

    await expect(can("tasks", "list")).resolves.toEqual({ can: true })
  })

  it("denies everything when unauthenticated", async () => {
    ensureAuthUserMock.mockResolvedValue(null)

    await expect(can("tasks", "import")).resolves.toEqual({ can: false })
  })
})
