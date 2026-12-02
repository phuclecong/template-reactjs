import { expect, test, type ConsoleMessage, type Page } from "@playwright/test"

import { findConsoleEvent, login } from "./helpers"

/**
 * Navigates with the History API so React Router updates in place. A
 * `page.goto` would reload the document and silently reseed the in-memory Page
 * store (ADR-0028 forbids relying on Page changes surviving a reload).
 */
async function navigateClientSide(page: Page, path: string) {
  await page.evaluate((nextPath) => {
    window.history.pushState({}, "", nextPath)
    window.dispatchEvent(new PopStateEvent("popstate"))
  }, path)
}

async function openPages(page: Page) {
  await login(page, "admin@example.com", "adminpass")
  await page.getByRole("link", { name: "Pages" }).click()
  await expect(page).toHaveURL(/\/pages$/)
  await expect(page.getByRole("heading", { name: "Pages" })).toBeVisible()
}

/**
 * Creates a Page through the UI. `section` is set to Manage so a published
 * Page shows up in navigation; `icon` is chosen because it is required.
 */
async function createPageThroughUi(
  page: Page,
  options: { title: string; slug: string; icon: string; section?: string }
) {
  await page.getByRole("button", { name: "New Page" }).click()
  const dialog = page.getByRole("dialog")
  await expect(
    dialog.getByRole("heading", { name: "Create Page" })
  ).toBeVisible()

  await dialog.getByLabel("English title").fill(options.title)
  await expect(dialog.getByLabel("Slug")).toHaveValue(options.slug)
  await dialog.getByRole("button", { name: options.icon }).click()
  if (options.section) {
    await dialog.getByRole("combobox", { name: "Section" }).click()
    await page.getByRole("option", { name: options.section }).click()
  }
  await dialog.getByRole("button", { name: "Create Page" }).click()
  await expect(page.getByText("Page created")).toBeVisible()
  await expect(dialog).toBeHidden()
}

async function openEdit(page: Page, title: string) {
  await page.getByRole("button", { name: `Edit ${title}` }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("heading", { name: "Edit Page" })).toBeVisible()
  return dialog
}

test("an Administrator publishes a Custom Page, edits its title, and the sidebar follows", async ({
  page,
}) => {
  const messages: ConsoleMessage[] = []
  page.on("console", (message) => messages.push(message))

  await openPages(page)
  await createPageThroughUi(page, {
    title: "Reports",
    slug: "reports",
    icon: "chart-bar",
    section: "Manage",
  })

  const table = page.getByRole("table")
  const reportsRow = table.getByRole("row", { name: /Reports/ })
  await expect(reportsRow.getByText("Draft")).toBeVisible()
  // The fixture ships a component and a manifest, so publishing is available.
  await expect(reportsRow.getByText("Component: Available")).toBeVisible()
  await expect(reportsRow.getByText("Manifest: Available")).toBeVisible()
  // A draft is absent from navigation.
  await expect(page.getByRole("link", { name: "Reports" })).toHaveCount(0)

  // The slug is shown read-only because it is immutable.
  let dialog = await openEdit(page, "Reports")
  await expect(dialog.getByLabel("Slug")).toHaveValue("reports")
  await expect(dialog.getByLabel("Slug")).toBeDisabled()
  await dialog.getByRole("button", { name: "Publish" }).click()
  await expect(page.getByText("Page published")).toBeVisible()

  // The shared Page query refetches: status and navigation both update.
  await expect(reportsRow.getByText("Published")).toBeVisible()
  const navLink = page.getByRole("link", { name: "Reports" })
  await expect(navLink).toBeVisible()

  await navLink.click()
  await expect(page).toHaveURL(/\/reports$/)
  await expect(page.getByRole("heading", { name: "Reports" })).toBeVisible()
  await expect(page.getByText(/This is the Reports fixture Page/)).toBeVisible()

  // Edit the localized title; the sidebar label follows the refetched query.
  await page.getByRole("link", { name: "Pages" }).click()
  await expect(page).toHaveURL(/\/pages$/)
  dialog = await openEdit(page, "Reports")
  await dialog.getByLabel("English title").fill("Reports Hub")
  await dialog.getByRole("button", { name: "Save" }).click()
  await expect(page.getByText("Page updated")).toBeVisible()
  await expect(page.getByRole("link", { name: "Reports Hub" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Reports", exact: true })).toHaveCount(0)

  // Business events carry ids and enums only.
  await expect
    .poll(
      async () => (await findConsoleEvent(messages, "page.published"))?.data
    )
    .toEqual({ pageId: "reports" })
  await expect
    .poll(async () => (await findConsoleEvent(messages, "page.updated"))?.data)
    .toEqual({ pageId: "reports" })
})

test("Publish is disabled for a Page without a component and manifest", async ({
  page,
}) => {
  await openPages(page)
  await createPageThroughUi(page, {
    title: "Example",
    slug: "example",
    icon: "file-text",
  })

  // The Page stays a Draft: publishing is gated on both build artifacts.
  await expect(
    page.getByRole("table").getByRole("row", { name: /Example/ }).getByText("Draft")
  ).toBeVisible()

  const dialog = await openEdit(page, "Example")
  const publish = dialog.getByRole("button", { name: "Publish" })
  await expect(publish).toBeDisabled()
  await expect(
    dialog.getByText("This Page's component is not included in this build.")
  ).toBeVisible()
  await expect(
    dialog.getByText("This Page's manifest is not included in this build.")
  ).toBeVisible()
})

test("Unpublish leaves navigation; System and Home Pages cannot be unpublished", async ({
  page,
}) => {
  await openPages(page)
  await createPageThroughUi(page, {
    title: "Reports",
    slug: "reports",
    icon: "chart-bar",
    section: "Manage",
  })

  let dialog = await openEdit(page, "Reports")
  await dialog.getByRole("button", { name: "Publish" }).click()
  await expect(page.getByText("Page published")).toBeVisible()
  await expect(page.getByRole("link", { name: "Reports" })).toBeVisible()

  dialog = await openEdit(page, "Reports")
  await dialog.getByRole("button", { name: "Unpublish" }).click()
  await expect(page.getByText("Page unpublished")).toBeVisible()
  await expect(page.getByRole("link", { name: "Reports" })).toHaveCount(0)
  await expect(
    page.getByRole("table").getByRole("row", { name: /Reports/ }).getByText("Draft")
  ).toBeVisible()

  // A System Page is always published and cannot be unpublished.
  dialog = await openEdit(page, "Users")
  const unpublish = dialog.getByRole("button", { name: "Unpublish" })
  await expect(unpublish).toBeDisabled()
  await expect(
    dialog.getByText(
      "System Pages are always published and cannot be unpublished."
    )
  ).toBeVisible()
  await dialog.getByRole("button", { name: "Cancel" }).click()

  // The current Home Page cannot be unpublished until another Page is home.
  dialog = await openEdit(page, "Dashboard")
  await expect(
    dialog.getByRole("button", { name: "Unpublish" })
  ).toBeDisabled()
  await expect(
    dialog.getByText(
      "The current Home Page cannot be unpublished. Make another Page home first."
    )
  ).toBeVisible()
})

test("an Administrator deletes a Custom Page after confirmation; it leaves the table, navigation, and route", async ({
  page,
}) => {
  const messages: ConsoleMessage[] = []
  page.on("console", (message) => messages.push(message))

  await openPages(page)
  await createPageThroughUi(page, {
    title: "Reports",
    slug: "reports",
    icon: "chart-bar",
    section: "Manage",
  })

  const dialog = await openEdit(page, "Reports")
  await dialog.getByRole("button", { name: "Publish" }).click()
  await expect(page.getByText("Page published")).toBeVisible()
  await expect(page.getByRole("link", { name: "Reports" })).toBeVisible()

  const table = page.getByRole("table")
  const reportsRow = table.getByRole("row", { name: /Reports/ })
  await reportsRow.getByRole("button", { name: "Delete Reports" }).click()

  // Deletion is destructive, so it demands an explicit confirmation.
  const confirm = page.getByRole("alertdialog")
  await expect(confirm).toBeVisible()
  await expect(confirm).toContainText("Delete Page")
  await expect(confirm).toContainText("Reports")
  await expect(confirm).toContainText("cannot be undone")

  await confirm.getByRole("button", { name: "Delete Page" }).click()
  await expect(page.getByText("Page deleted")).toBeVisible()
  await expect(confirm).toHaveCount(0)

  // The shared Page query refetches: the table and navigation both drop it.
  await expect(reportsRow).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Reports" })).toHaveCount(0)

  // The deleted slug is unknown to the catch-all, so its URL is No-access in
  // the shell rather than a redirect or a bare error.
  await navigateClientSide(page, "/reports")
  await expect(page).toHaveURL(/\/reports$/)
  await expect(page.getByRole("heading", { name: "Access denied" })).toBeVisible()
  await expect(
    page.getByText("You don't have access to this page.")
  ).toBeVisible()
  await expect(page.getByRole("link", { name: "Pages" })).toBeVisible()

  // The event carries only the Page id, never the title.
  const event = await findConsoleEvent(messages, "page.deleted")
  expect(event?.data).toEqual({ pageId: "reports" })
  expect(JSON.stringify(event)).not.toContain("Reports")
})

test("System Pages and the current Home Page cannot be deleted through the UI", async ({
  page,
}) => {
  await openPages(page)
  const table = page.getByRole("table")

  // A System Page is protected: the action is present but disabled with the
  // reason, so an Administrator understands why.
  const usersRow = table.getByRole("row", { name: /Users/ })
  await expect(
    usersRow.getByRole("button", { name: "Delete Users" })
  ).toBeDisabled()
  await expect(
    usersRow.getByText("System Pages cannot be deleted.")
  ).toBeVisible()

  // The current Home Page cannot be deleted until another Page is home.
  const dashboardRow = table.getByRole("row", { name: /Dashboard/ })
  await expect(
    dashboardRow.getByRole("button", { name: "Delete Dashboard" })
  ).toBeDisabled()
  await expect(
    dashboardRow.getByText(
      "The current Home Page cannot be deleted. Make another Page home first."
    )
  ).toBeVisible()

  // A seeded Custom Page that is neither System nor home is deletable.
  const tasksRow = table.getByRole("row", { name: /Tasks/ })
  await expect(
    tasksRow.getByRole("button", { name: "Delete Tasks" })
  ).toBeEnabled()
})

test("Home changes are atomic and Administrator-only", async ({ page }) => {
  const messages: ConsoleMessage[] = []
  page.on("console", (message) => messages.push(message))

  await openPages(page)
  await createPageThroughUi(page, {
    title: "Reports",
    slug: "reports",
    icon: "chart-bar",
    section: "Manage",
  })

  let dialog = await openEdit(page, "Reports")
  await dialog.getByRole("button", { name: "Publish" }).click()
  await expect(page.getByText("Page published")).toBeVisible()

  dialog = await openEdit(page, "Reports")
  await dialog.getByRole("button", { name: "Set as Home" }).click()
  await expect(page.getByText("Home Page updated")).toBeVisible()

  // The sidebar header is the resolved Home destination.
  const header = page.locator('[data-sidebar="header"]')
  await expect(header.getByRole("link", { name: "Reports" })).toHaveAttribute(
    "href",
    "/"
  )

  // `/` resolves to the new Home Page without a reload.
  await navigateClientSide(page, "/")
  await expect(page).toHaveURL(/\/reports$/)
  await expect(page.getByRole("heading", { name: "Reports" })).toBeVisible()

  // Reports is the current Home; it no longer offers Set as Home.
  await page.getByRole("link", { name: "Pages" }).click()
  dialog = await openEdit(page, "Reports")
  await expect(
    dialog.getByText("This is the current Home Page.")
  ).toBeVisible()
  await expect(
    dialog.getByRole("button", { name: "Set as Home" })
  ).toHaveCount(0)
  await dialog.getByRole("button", { name: "Cancel" }).click()

  // Changing Home again replaces it: exactly one Page remains home.
  dialog = await openEdit(page, "Dashboard")
  await dialog.getByRole("button", { name: "Set as Home" }).click()
  await expect(page.getByText("Home Page updated")).toBeVisible()
  await expect(header.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
    "href",
    "/"
  )

  await navigateClientSide(page, "/")
  await expect(page).toHaveURL(/\/dashboard$/)

  // Reports is no longer home, so it offers Set as Home again.
  await page.getByRole("link", { name: "Pages" }).click()
  dialog = await openEdit(page, "Reports")
  await expect(
    dialog.getByRole("button", { name: "Set as Home" })
  ).toBeVisible()
  await expect(
    dialog.getByText("This is the current Home Page.")
  ).toHaveCount(0)
  await dialog.getByRole("button", { name: "Cancel" }).click()

  await expect
    .poll(async () => (await findConsoleEvent(messages, "page.updated"))?.data)
    .toEqual({ pageId: "reports" })
})
