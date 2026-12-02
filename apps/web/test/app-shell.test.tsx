// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react"
import { I18nextProvider } from "react-i18next"
import { MemoryRouter } from "react-router-dom"
import { Refine, type DataProvider } from "@refinedev/core"
import { beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/utils/i18n"
import { AppShell } from "@/components/app-shell"
import type { ShellUser } from "@/providers/auth-provider"

// The shell and sidebar read the shared Page access query; the harness stubs
// it so the unit test does not need a `custom` data-provider method. The
// snapshot is mutable so a test can exercise definition-driven breadcrumbs.
type PageSummaryLike = {
  id: string
  title: { en: string; vi?: string }
  access: { view: boolean; edit: boolean; administer: boolean }
}

const pageAccess = vi.hoisted(() => ({
  pages: [] as PageSummaryLike[],
  homePath: "/dashboard" as string | null,
}))

vi.mock("@/providers/page-access", () => ({
  usePageAccess: () => ({
    pages: pageAccess.pages,
    isLoading: false,
    isAdministrator: false,
    getAccess: () => ({ view: true, edit: true, administer: false }),
    invalidatePageAccess: vi.fn(),
    homePath: pageAccess.homePath,
  }),
}))

const USER: ShellUser = {
  name: "Ada Admin",
  email: "admin@example.com",
  // Deliberately unsorted: the footer sorts before joining.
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

function renderShellAt(path = "/dashboard") {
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
  pageAccess.pages = []
  pageAccess.homePath = "/dashboard"
  await i18n.changeLanguage("en")
})

describe("AppShell viewport frame", () => {
  it("places the scroll region below the fixed header, not around it", () => {
    const { container } = renderShellAt()

    const wrapper = container.querySelector('[data-slot="sidebar-wrapper"]')
    expect(wrapper).not.toBeNull()

    const inset = container.querySelector('[data-slot="sidebar-inset"]')
    expect(inset).not.toBeNull()

    // The header is the fixed band and the route content scrolls below it, so
    // the header must stay outside the scrolling region.
    const header = inset?.querySelector<HTMLElement>("header") ?? null
    expect(header).not.toBeNull()

    const content = container.querySelector<HTMLElement>(
      '[data-slot="shell-content"]'
    )
    expect(content).not.toBeNull()
    expect(inset).toContainElement(content)
    expect(content).not.toContainElement(header)
    expect(header?.nextElementSibling).toBe(content)
    expect(content).toContainElement(screen.getByText("Page content"))
  })

  it("shows every held Role title sorted and comma-joined in the footer", () => {
    const { container } = renderShellAt()

    const footer = container.querySelector('[data-sidebar="footer"]')
    expect(footer).not.toBeNull()
    expect(
      within(footer as HTMLElement).getByText("Administrator, Member")
    ).toBeVisible()
  })
})

describe("AppShell breadcrumb", () => {
  it("labels a Page crumb with its localized definition title", async () => {
    pageAccess.pages = [
      {
        id: "reports",
        title: { en: "Reports", vi: "Báo cáo" },
        access: { view: true, edit: true, administer: false },
      },
    ]
    await i18n.changeLanguage("vi")

    renderShellAt("/reports")

    const breadcrumb = screen.getByRole("navigation", { name: "breadcrumb" })
    expect(
      within(breadcrumb).getByRole("link", { name: "Báo cáo" })
    ).toHaveAttribute("aria-current", "page")
  })

  it("keeps the chrome labels for the Pages and Profile surfaces", () => {
    renderShellAt("/pages")

    const breadcrumb = screen.getByRole("navigation", { name: "breadcrumb" })
    expect(
      within(breadcrumb).getByRole("link", { name: "Pages" })
    ).toHaveAttribute("aria-current", "page")
  })

  it("does not repeat the Home Page slug as a nested crumb", () => {
    renderShellAt("/dashboard")

    const breadcrumb = screen.getByRole("navigation", { name: "breadcrumb" })
    const crumbs = within(breadcrumb).getAllByRole("link")
    expect(crumbs).toHaveLength(1)
    expect(crumbs[0]).toHaveTextContent("Dashboard")
    expect(crumbs[0]).toHaveAttribute("aria-current", "page")
  })
})
