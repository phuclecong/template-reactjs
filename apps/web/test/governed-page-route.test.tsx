// @vitest-environment jsdom
import { render, screen } from "@testing-library/react"
import { I18nextProvider } from "react-i18next"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/utils/i18n"
import { GovernedPageRoute, PagesAdminRoute } from "@/routes/page-guard"

type Summary = {
  id: string
  title: { en: string; vi?: string }
  access: { view: boolean; edit: boolean; administer: boolean }
}

const access = vi.hoisted(() => ({
  pages: [] as Summary[] | null,
  isLoading: false,
  isAdministrator: false,
  homePath: null as string | null,
}))

vi.mock("@/providers/page-access", () => ({
  usePageAccess: () => ({
    pages: access.pages,
    isLoading: access.isLoading,
    isAdministrator: access.isAdministrator,
    getAccess: (pageId: string) =>
      access.pages?.find((page) => page.id === pageId)?.access ?? null,
    invalidatePageAccess: vi.fn(),
    homePath: access.homePath,
  }),
}))

const pageComponents = vi.hoisted(() => {
  const present = new Set<string>()
  return {
    present,
    load: vi.fn(async () => ({ default: () => null })),
    has: (slug: string) => present.has(slug),
  }
})

vi.mock("@/pages/page-components", () => ({
  hasPageComponent: pageComponents.has,
  loadPageComponent: pageComponents.load,
  pageComponentLoader: (slug: string) => () => pageComponents.load(slug),
  hasPageManifest: () => false,
  PAGE_MANIFEST_SLUGS: new Set<string>(),
}))

function summary(
  id: string,
  view: boolean,
  title?: { en: string; vi?: string },
  administer = false
): Summary {
  return {
    id,
    title: title ?? { en: id[0]!.toUpperCase() + id.slice(1) },
    access: { view, edit: view, administer },
  }
}

function LocationDisplay() {
  const { pathname } = useLocation()
  return <div data-testid="location">{pathname}</div>
}

function renderPageRoute(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <I18nextProvider i18n={i18n}>
        <LocationDisplay />
        <Routes>
          <Route path=":slug/*" element={<GovernedPageRoute />} />
          <Route path="/" element={<div>home route</div>} />
        </Routes>
      </I18nextProvider>
    </MemoryRouter>
  )
}

function renderPagesRoute() {
  return render(
    <MemoryRouter initialEntries={["/pages"]}>
      <I18nextProvider i18n={i18n}>
        <Routes>
          <Route element={<PagesAdminRoute />}>
            <Route path="/pages" element={<div>Pages table</div>} />
          </Route>
        </Routes>
      </I18nextProvider>
    </MemoryRouter>
  )
}

beforeEach(async () => {
  access.pages = []
  access.isLoading = false
  access.isAdministrator = false
  access.homePath = null
  pageComponents.present.clear()
  pageComponents.load.mockClear()
  pageComponents.load.mockImplementation(async () => ({
    default: () => null,
  }))
  await i18n.changeLanguage("en")
})

describe("GovernedPageRoute", () => {
  it("paints a neutral in-shell skeleton while the access snapshot resolves", () => {
    access.isLoading = true
    access.pages = null

    renderPageRoute("/tasks")

    expect(screen.getByRole("status")).toHaveTextContent("Loading…")
    expect(screen.queryByText("Access denied")).toBeNull()
  })

  it("renders No-access at the same URL for an unknown slug", () => {
    renderPageRoute("/ghost")

    expect(
      screen.getByRole("heading", { name: "Access denied" })
    ).toBeVisible()
    expect(
      screen.getByText("You don't have access to this page.")
    ).toBeVisible()
    expect(screen.getByTestId("location")).toHaveTextContent("/ghost")
    expect(screen.queryByText("home route")).toBeNull()
  })

  it("denies a known Page without importing its component", () => {
    access.pages = [summary("tasks", false)]
    pageComponents.present.add("tasks")

    renderPageRoute("/tasks")

    expect(
      screen.getByText("You don't have access to the Tasks page.")
    ).toBeVisible()
    expect(pageComponents.load).not.toHaveBeenCalled()
  })

  it("shows a distinct not-implemented surface when the component is missing", () => {
    access.pages = [summary("tasks", true)]

    renderPageRoute("/tasks")

    expect(
      screen.getByRole("heading", { name: "Not implemented yet" })
    ).toBeVisible()
    expect(
      screen.getByText(/not included in this build/)
    ).toBeVisible()
    expect(pageComponents.load).not.toHaveBeenCalled()
  })

  it("renders the Page component lazily when the caller may view it", async () => {
    access.pages = [summary("tasks", true)]
    pageComponents.present.add("tasks")
    pageComponents.load.mockResolvedValue({
      default: () => <div>Tasks body</div>,
    })

    renderPageRoute("/tasks")

    expect(await screen.findByText("Tasks body")).toBeVisible()
    expect(pageComponents.load).toHaveBeenCalledWith("tasks")
  })

  it("renders the owning Page component for a nested path", async () => {
    access.pages = [summary("tasks", true)]
    pageComponents.present.add("tasks")
    pageComponents.load.mockResolvedValue({
      default: () => <div>Nested tasks body</div>,
    })

    renderPageRoute("/tasks/123")

    expect(await screen.findByText("Nested tasks body")).toBeVisible()
    expect(pageComponents.load).toHaveBeenCalledWith("tasks")
  })

  it("uses the Page definition's localized title on the No-access page", () => {
    access.pages = [summary("tasks", false, { en: "Tasks", vi: "Công việc" })]
    pageComponents.present.add("tasks")

    return i18n.changeLanguage("vi").then(() => {
      renderPageRoute("/tasks")

      expect(
        screen.getByText(
          "Bạn không có quyền truy cập vào trang Công việc."
        )
      ).toBeVisible()
    })
  })

  it("offers the resolved home link on No-access", () => {
    access.pages = [
      summary("dashboard", true),
      summary("tasks", false),
    ]
    access.homePath = "/dashboard"
    pageComponents.present.add("tasks")

    renderPageRoute("/tasks")

    expect(screen.getByRole("link", { name: "Go to Dashboard" })).toHaveAttribute(
      "href",
      "/dashboard"
    )
  })
})

describe("PagesAdminRoute", () => {
  it("paints the Pages skeleton while the access snapshot resolves", () => {
    access.isLoading = true
    access.pages = null

    renderPagesRoute()

    expect(screen.getByRole("status")).toHaveTextContent("Loading pages…")
    expect(screen.queryByText("Pages table")).toBeNull()
    expect(screen.queryByText("Access denied")).toBeNull()
  })

  it("renders the route for an Administrator", () => {
    access.isAdministrator = true
    access.pages = [summary("tasks", true)]

    renderPagesRoute()

    expect(screen.getByText("Pages table")).toBeVisible()
  })

  it("renders the route for a non-Administrator who administers a Page", () => {
    access.pages = [summary("tasks", true, undefined, true)]

    renderPagesRoute()

    expect(screen.getByText("Pages table")).toBeVisible()
  })

  it("renders No-access at the same URL for an ordinary authenticated User", () => {
    access.pages = [summary("tasks", true)]

    renderPagesRoute()

    expect(
      screen.getByRole("heading", { name: "Access denied" })
    ).toBeVisible()
    expect(screen.getByText("You don't have access to this page.")).toBeVisible()
    expect(screen.queryByText("Pages table")).toBeNull()
  })
})
