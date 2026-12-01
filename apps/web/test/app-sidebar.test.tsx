// @vitest-environment jsdom
import { render, within } from "@testing-library/react"
import { I18nextProvider } from "react-i18next"
import { MemoryRouter } from "react-router-dom"
import { Refine, type DataProvider } from "@refinedev/core"
import { beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/utils/i18n"
import { AppShell } from "@/components/app-shell"
import type { ShellUser } from "@/providers/auth-provider"

// The sidebar filters nav items by Page access; stub the query so every seeded
// Page is viewable and the unit test does not need a `custom` data-provider.
vi.mock("@/providers/page-access", () => ({
  usePageAccess: () => ({
    pages: [],
    isLoading: false,
    isAdministrator: false,
    getAccess: () => ({ view: true, edit: true, administer: false }),
    invalidatePageAccess: vi.fn(),
    homePath: "/dashboard",
  }),
}))

const USER: ShellUser = {
  name: "Ada Admin",
  email: "admin@example.com",
  roles: [
    { id: "rol_member", title: "Member", status: "active" },
    { id: "rol_admin", title: "Administrator", status: "active" },
  ],
}

const dataProvider = {
  getList: async () => ({ data: [], total: 0 }),
  getOne: async () => ({ data: {} }),
  create: async () => ({ data: {} }),
  update: async () => ({ data: {} }),
  deleteOne: async () => ({ data: {} }),
  getApiUrl: () => "/api",
} as unknown as DataProvider

function renderShellAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <I18nextProvider i18n={i18n}>
        <Refine
          dataProvider={dataProvider}
          options={{ syncWithLocation: false, disableTelemetry: true }}
        >
          <AppShell user={USER}>
            <div>Page content</div>
          </AppShell>
        </Refine>
      </I18nextProvider>
    </MemoryRouter>
  )
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
})

describe("AppSidebar derives from the page registry", () => {
  it("renders the header Dashboard link and the nav items in registry order", () => {
    const { container } = renderShellAt("/dashboard")

    const sidebar = container.querySelector('[data-slot="sidebar"]')
    expect(sidebar).not.toBeNull()

    const links = within(sidebar as HTMLElement).getAllByRole("link")
    expect(links.map((link) => link.textContent)).toEqual([
      "Dashboard",
      "Tasks",
      "Users",
      "Roles",
      "Settings",
    ])
  })

  it("renders the Manage and Preferences sections", () => {
    const { container } = renderShellAt("/dashboard")

    const sidebar = within(container.querySelector('[data-slot="sidebar"]') as HTMLElement)
    expect(sidebar.getByText("Manage")).toBeVisible()
    expect(sidebar.getByText("Preferences")).toBeVisible()
  })

  it("highlights the page that owns a nested path", () => {
    const { container } = renderShellAt("/tasks/123")

    const sidebar = within(
      container.querySelector('[data-slot="sidebar"]') as HTMLElement
    )
    expect(sidebar.getByRole("link", { name: "Tasks" })).toHaveAttribute(
      "data-active"
    )
    expect(sidebar.getByRole("link", { name: "Users" })).not.toHaveAttribute(
      "data-active"
    )
    expect(sidebar.getByRole("link", { name: "Settings" })).not.toHaveAttribute(
      "data-active"
    )
  })
})
