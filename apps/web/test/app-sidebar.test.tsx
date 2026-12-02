// @vitest-environment jsdom
import { render, within } from "@testing-library/react"
import { I18nextProvider } from "react-i18next"
import { MemoryRouter } from "react-router-dom"
import { Refine, type DataProvider } from "@refinedev/core"
import { beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/utils/i18n"
import { AppShell } from "@/components/app-shell"
import type { ShellUser } from "@/providers/auth-provider"

/**
 * A Page summary as the sidebar consumes it: flat definition fields plus the
 * caller's effective access. Navigation never reads `settings` or the audit
 * fields, so the harness leaves them out.
 */
type Summary = {
  id: string
  system?: boolean
  status: "draft" | "published"
  title: { en: string; vi?: string }
  icon: string
  section: "manage" | "preferences" | null
  order: number
  isHome: boolean
  access: { view: boolean; edit: boolean; administer: boolean }
}

// The sidebar, home header, and breadcrumb all read the one shared Page access
// query. The snapshot is mutable so a test can rerender it as a refetch would.
const pageAccess = vi.hoisted(() => ({
  pages: [] as Summary[] | null,
  isAdministrator: false,
  homePath: null as string | null,
}))

vi.mock("@/providers/page-access", () => ({
  usePageAccess: () => ({
    pages: pageAccess.pages,
    isLoading: false,
    isAdministrator: pageAccess.isAdministrator,
    getAccess: (pageId: string) =>
      pageAccess.pages?.find((page) => page.id === pageId)?.access ?? null,
    invalidatePageAccess: vi.fn(),
    homePath: pageAccess.homePath,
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

const VIEW = { view: true, edit: true, administer: false }
const ADMINISTER = { view: true, edit: true, administer: true }
const DENIED = { view: false, edit: false, administer: false }

function page(id: string, overrides: Partial<Summary> = {}): Summary {
  return {
    id,
    system: false,
    status: "published",
    title: { en: id[0]!.toUpperCase() + id.slice(1) },
    icon: "file-text",
    section: "manage",
    order: 0,
    isHome: false,
    access: VIEW,
    ...overrides,
  }
}

function renderShellAt(path = "/") {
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

function headerOf(container: HTMLElement): HTMLElement {
  return container.querySelector('[data-sidebar="header"]') as HTMLElement
}

function navOf(container: HTMLElement): HTMLElement {
  return container.querySelector('[data-slot="sidebar-content"]') as HTMLElement
}

function navLabels(container: HTMLElement): string[] {
  return within(navOf(container))
    .getAllByRole("link")
    .map((link) => link.textContent ?? "")
}

beforeEach(async () => {
  pageAccess.pages = []
  pageAccess.isAdministrator = false
  pageAccess.homePath = null
  await i18n.changeLanguage("en")
})

describe("AppSidebar navigation", () => {
  it("renders only published Pages the caller can view", () => {
    pageAccess.pages = [
      page("tasks"),
      page("users", { access: DENIED }),
      page("roles", { status: "draft" }),
      page("settings", { section: "preferences" }),
    ]

    const { container } = renderShellAt("/tasks")

    expect(navLabels(container)).toEqual(["Tasks", "Settings"])
  })

  it("groups by section and orders by order then slug", () => {
    pageAccess.pages = [
      page("tasks", { order: 5 }),
      page("users", { order: 2 }),
      page("roles", { order: 2 }),
      page("settings", { order: 1, section: "preferences" }),
      page("alpha", { order: 1, section: "preferences" }),
    ]

    const { container } = renderShellAt("/tasks")

    expect(navLabels(container)).toEqual([
      "Roles",
      "Users",
      "Tasks",
      "Alpha",
      "Settings",
    ])
  })

  it("hides a section left with no viewable Pages", () => {
    pageAccess.pages = [page("settings", { section: "preferences" })]

    const { container } = renderShellAt("/settings")

    const nav = within(navOf(container))
    expect(nav.getByText("Preferences")).toBeVisible()
    expect(nav.queryByText("Manage")).toBeNull()
  })

  it("does not render a Page with no section in navigation", () => {
    pageAccess.pages = [page("dashboard", { section: null }), page("tasks")]
    pageAccess.homePath = "/dashboard"

    const { container } = renderShellAt("/dashboard")

    expect(navLabels(container)).toEqual(["Tasks"])
  })

  it("renders the localized definition title with a vi to en fallback", async () => {
    pageAccess.pages = [
      page("tasks", { title: { en: "Tasks", vi: "Công việc" } }),
      page("users", { title: { en: "Users" } }),
    ]
    await i18n.changeLanguage("vi")

    const { container } = renderShellAt("/tasks")

    expect(navLabels(container)).toEqual(["Công việc", "Users"])
  })

  it("resolves the active item from the current path, including nested paths", () => {
    pageAccess.pages = [page("tasks"), page("users")]

    const { container } = renderShellAt("/tasks/123")

    const nav = within(navOf(container))
    expect(nav.getByRole("link", { name: "Tasks" })).toHaveAttribute(
      "data-active"
    )
    expect(nav.getByRole("link", { name: "Users" })).not.toHaveAttribute(
      "data-active"
    )
  })

  it("does not treat a slug with a shared prefix as active", () => {
    pageAccess.pages = [page("tasks"), page("tasksx")]

    const { container } = renderShellAt("/tasksx")

    const nav = within(navOf(container))
    expect(nav.getByRole("link", { name: "Tasks" })).not.toHaveAttribute(
      "data-active"
    )
    expect(nav.getByRole("link", { name: "Tasksx" })).toHaveAttribute(
      "data-active"
    )
  })

  it("refetches Page definitions into the rendered navigation", () => {
    pageAccess.pages = [page("tasks", { title: { en: "Tasks" } })]
    pageAccess.homePath = "/tasks"

    const { container, rerender } = renderShellAt("/tasks")
    expect(navLabels(container)).toEqual(["Tasks"])

    pageAccess.pages = [
      page("tasks", {
        title: { en: "Work" },
        order: 2,
        section: "preferences",
      }),
    ]
    rerender(
      <MemoryRouter initialEntries={["/tasks"]}>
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

    expect(navLabels(container)).toEqual(["Work"])
    expect(within(navOf(container)).getByText("Preferences")).toBeVisible()
  })
})

describe("AppSidebar home header", () => {
  it("links to `/` using the resolved home Page's title", () => {
    pageAccess.pages = [
      page("dashboard", { section: null, isHome: true }),
      page("tasks"),
    ]
    pageAccess.homePath = "/dashboard"

    const { container } = renderShellAt("/dashboard")

    const header = within(headerOf(container))
    expect(header.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
      "href",
      "/"
    )
  })

  it("uses the accessible fallback destination when the home Page is denied", () => {
    pageAccess.pages = [
      page("dashboard", {
        section: null,
        isHome: true,
        access: DENIED,
      }),
      page("tasks"),
    ]
    pageAccess.homePath = "/tasks"

    const { container } = renderShellAt("/tasks")

    const header = within(headerOf(container))
    expect(header.getByRole("link", { name: "Tasks" })).toHaveAttribute(
      "href",
      "/"
    )
    expect(header.queryByText("Dashboard")).toBeNull()
  })

  it("renders the header without a link when no Page is accessible", () => {
    pageAccess.pages = [page("dashboard", { access: DENIED })]
    pageAccess.homePath = null

    const { container } = renderShellAt("/")

    const header = headerOf(container)
    expect(header).not.toBeNull()
    expect(within(header).queryAllByRole("link")).toHaveLength(0)
  })

  it("falls back to a neutral icon for a Page whose icon is not mapped", () => {
    pageAccess.pages = [page("tasks", { icon: "not-a-real-icon" })]
    pageAccess.homePath = "/tasks"

    const { container } = renderShellAt("/tasks")

    // The shell renders rather than throwing on a bad definition.
    expect(within(headerOf(container)).getByText("Tasks")).toBeVisible()
    expect(navLabels(container)).toEqual(["Tasks"])
  })
})

describe("AppSidebar Pages admin entry", () => {
  it("shows the Pages entry to an Administrator", () => {
    pageAccess.pages = [page("tasks")]
    pageAccess.isAdministrator = true

    const { container } = renderShellAt("/tasks")

    expect(
      within(navOf(container)).getByRole("link", { name: "Pages" })
    ).toHaveAttribute("href", "/pages")
  })

  it("shows the Pages entry to a non-Administrator who administers a Page", () => {
    pageAccess.pages = [page("tasks", { access: ADMINISTER })]

    const { container } = renderShellAt("/tasks")

    expect(
      within(navOf(container)).getByRole("link", { name: "Pages" })
    ).toHaveAttribute("href", "/pages")
  })

  it("hides the Pages entry from a User who administers no Page", () => {
    pageAccess.pages = [page("tasks")]

    const { container } = renderShellAt("/tasks")

    expect(
      within(navOf(container)).queryByRole("link", { name: "Pages" })
    ).toBeNull()
  })

  it("keeps the Pages entry when every governed Manage Page is hidden", () => {
    pageAccess.pages = [page("users", { access: DENIED })]
    pageAccess.isAdministrator = true

    const { container } = renderShellAt("/pages")

    expect(navLabels(container)).toEqual(["Pages"])
  })
})
