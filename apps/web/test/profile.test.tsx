// @vitest-environment jsdom
import type { ReactNode } from "react"
import { render, screen } from "@testing-library/react"
import { I18nextProvider } from "react-i18next"
import { Refine, type DataProvider } from "@refinedev/core"
import { beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/utils/i18n"

const { PROFILE } = vi.hoisted(() => ({
  PROFILE: {
    id: "usr_bob",
    name: "Bob Multi",
    email: "bob@example.com",
    // Deliberately unsorted: the Profile sorts before joining.
    roles: [
      { id: "rol_manager", title: "Manager", status: "active" },
      { id: "rol_member", title: "Member", status: "active" },
    ],
    hasPassword: true,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    createdBy: null,
    updatedBy: null,
  },
}))

vi.mock("@/pages/profile/hooks/use-current-user-profile", () => ({
  CURRENT_USER_QUERY_KEY: ["profile", "me"],
  useCurrentUserProfile: () => ({
    profile: PROFILE,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}))

import { ProfileView } from "@/pages/profile"

const dataProvider = {
  getList: async () => ({ data: [], total: 0 }),
  getOne: async () => ({ data: {} }),
  create: async () => ({ data: {} }),
  update: async () => ({ data: {} }),
  deleteOne: async () => ({ data: {} }),
  getApiUrl: () => "/api",
} as unknown as DataProvider

function renderProfile() {
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <I18nextProvider i18n={i18n}>
        <Refine
          dataProvider={dataProvider}
          options={{ syncWithLocation: false, disableTelemetry: true }}
        >
          {children}
        </Refine>
      </I18nextProvider>
    )
  }

  return render(<ProfileView />, { wrapper: Wrapper })
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
})

describe("Profile Role display", () => {
  it("shows every held Role title sorted, comma-joined, under a plural label", () => {
    renderProfile()

    expect(screen.getByText("Roles")).toBeVisible()
    expect(screen.getByText("Manager, Member")).toBeVisible()
    expect(screen.queryByText("Role", { exact: true })).toBeNull()
  })

  it("uses the Vietnamese plural label", async () => {
    await i18n.changeLanguage("vi")
    renderProfile()

    expect(screen.getByText("Vai trò")).toBeVisible()
    expect(screen.getByText("Manager, Member")).toBeVisible()
  })
})
