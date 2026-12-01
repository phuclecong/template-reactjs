import { expect, test, type ConsoleMessage, type Page } from "@playwright/test"

import {
  findConsoleEvent,
  login,
  loginExpecting,
  loginToTasks,
  openTasks,
  rowByText,
  scrollRowIntoView,
} from "./helpers"

/**
 * Directly replaces a Page's access settings through the mock API, using the
 * current session's bearer token. Mirrors the `seedRoles` helper: the worker is
 * probed until it serves JSON, then a single `PUT /pages/{id}` writes the
 * settings. Page access changes are not Live events, so the caller reloads or
 * navigates after this write.
 */
async function setPageAccess(page: Page, pageId: string, body: unknown) {
  await page.evaluate(
    async ({ id, settings }) => {
      const raw = sessionStorage.getItem("auth.session")
      const token =
        raw === null
          ? null
          : ((JSON.parse(raw) as { token?: string }).token ?? null)
      const headers = {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      }

      let workerReady = false
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const probe = await fetch("/api/pages", { headers })
        const contentType = probe.headers.get("content-type") ?? ""
        if (probe.status !== 404 && contentType.includes("application/json")) {
          workerReady = true
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      if (!workerReady) {
        throw new Error("The mock worker did not start serving page requests.")
      }

      const response = await fetch(`/api/pages/${id}`, {
        method: "PUT",
        headers,
        body: JSON.stringify(settings),
      })
      if (!response.ok) {
        throw new Error(`Failed to set Page access: ${response.status}`)
      }
    },
    { id: pageId, settings: body }
  )
}

/** Signs out through the sidebar footer, back to the login page. */
async function signOut(page: Page) {
  await page.locator('[data-sidebar="footer"]').getByRole("button").click()
  await page.getByRole("menuitem", { name: "Sign out" }).click()
  await expect(page).toHaveURL(/\/login$/)
}

test("an Administrator switches Tasks to private and emits the Business event", async ({
  page,
}) => {
  const messages: ConsoleMessage[] = []
  page.on("console", (message) => messages.push(message))

  await loginToTasks(page, "admin@example.com", "adminpass")

  await page.getByRole("button", { name: "Access settings" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByRole("heading", { name: "Access settings" })
  ).toBeVisible()

  // The seeded Administrator Role Page admin is shown read-only.
  await expect(dialog.getByText("Administrator")).toBeVisible()

  await dialog.getByRole("combobox", { name: "Access mode" }).click()
  await page.getByRole("option", { name: "Private" }).click()
  await dialog.getByRole("button", { name: "Save" }).click()

  await expect(page.getByText("Access settings saved")).toBeVisible()
  await expect(dialog).toBeHidden()

  await expect
    .poll(
      async () =>
        (await findConsoleEvent(messages, "page.access_updated"))?.data
    )
    .toEqual({ pageId: "tasks", accessMode: "private" })
})

test("a member without Tasks access loses the nav item and gets No-access", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")
  await setPageAccess(page, "tasks", {
    accessMode: "private",
    admins: [{ type: "role", id: "rol_admin" }],
    permissions: [],
  })
  await signOut(page)

  await login(page, "member@example.com", "memberpass")

  // Wait for the access query to resolve, then prove Tasks is filtered out
  // while other viewable Pages remain.
  await expect(page.getByRole("link", { name: "Users" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Tasks" })).toHaveCount(0)

  // Direct URL entry renders the in-shell No-access page at the same URL.
  await page.goto("/tasks")
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(
    page.getByRole("heading", { name: "Access denied" })
  ).toBeVisible()
  await expect(
    page.getByText("You don't have access to the Tasks page.")
  ).toBeVisible()

  // The offered route goes to the resolved home (Dashboard is still public).
  await page.getByRole("link", { name: "Go to Dashboard" }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
})

test("a member with Tasks view gets read-only affordances", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")
  await setPageAccess(page, "tasks", {
    accessMode: "private",
    admins: [{ type: "role", id: "rol_admin" }],
    permissions: [{ type: "role", id: "rol_member", level: "view" }],
  })
  await signOut(page)

  await login(page, "member@example.com", "memberpass")
  await page.getByRole("link", { name: "Tasks" }).click()
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(page.getByRole("table")).toBeVisible()

  await expect(page.getByRole("button", { name: "New task" })).toHaveCount(0)
  await expect(
    page.getByRole("button", { name: "Import", exact: true })
  ).toHaveCount(0)
  await expect(
    page.getByRole("button", { name: "Export", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("checkbox", { name: "Select all tasks" })
  ).toHaveAttribute("aria-disabled", "true")
  await expect(
    page.getByRole("button", { name: "Edit", exact: true }).first()
  ).toBeDisabled()
})

test("a non-Administrator Page admin administers only their Page and transfers it", async ({
  page,
}) => {
  // Make the member a Page admin of Tasks alongside the seeded Administrator
  // Role entry, then sign in as that member.
  await login(page, "admin@example.com", "adminpass")
  await setPageAccess(page, "tasks", {
    accessMode: "public",
    admins: [
      { type: "role", id: "rol_admin" },
      { type: "user", id: "usr_member" },
    ],
    permissions: [],
  })
  await signOut(page)

  await login(page, "member@example.com", "memberpass")
  await openTasks(page)

  // The delegated Page admin sees the action on the Page they administer.
  const accessButton = page.getByRole("button", { name: "Access settings" })
  await expect(accessButton).toBeVisible()
  await accessButton.click()

  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByRole("heading", { name: "Access settings" })
  ).toBeVisible()

  // The seeded Administrator Role entry is shown (non-removable) and the
  // member is listed as a removable admin.
  await expect(dialog.getByText("Administrator")).toBeVisible()
  await expect(dialog.getByText("Alice Member")).toBeVisible()

  // Add Bob as a replacement admin, then remove the member in the same save.
  await dialog.getByRole("combobox", { name: "Add a Page admin" }).click()
  await page.getByRole("option", { name: "Bob Multi" }).click()
  await dialog.getByRole("button", { name: "Add", exact: true }).click()
  await expect(dialog.getByText("Bob Multi")).toBeVisible()

  await dialog.getByRole("button", { name: "Remove Alice Member" }).click()
  await expect(dialog.getByText("Alice Member")).toHaveCount(0)

  await dialog.getByRole("button", { name: "Save" }).click()
  await expect(page.getByText("Access settings saved")).toBeVisible()
  await expect(dialog).toBeHidden()

  // The member no longer administers Tasks, so the action disappears.
  await expect(accessButton).toHaveCount(0)
})

test("a member with Tasks edit sees the write affordances", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")
  await setPageAccess(page, "tasks", {
    accessMode: "private",
    admins: [{ type: "role", id: "rol_admin" }],
    permissions: [{ type: "role", id: "rol_member", level: "edit" }],
  })
  await signOut(page)

  await login(page, "member@example.com", "memberpass")
  await page.getByRole("link", { name: "Tasks" }).click()
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(page.getByRole("table")).toBeVisible()

  await expect(page.getByRole("button", { name: "New task" })).toBeVisible()
  await expect(
    page.getByRole("button", { name: "Import", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("checkbox", { name: "Select all tasks" })
  ).toBeVisible()
})

test("a Tasks-only viewer still sees assignee names on the Tasks table", async ({
  page,
}) => {
  // Remove the member's Users view while keeping the seeded public Tasks Page.
  await login(page, "admin@example.com", "adminpass")
  await setPageAccess(page, "users", {
    accessMode: "private",
    admins: [{ type: "role", id: "rol_admin" }],
    permissions: [],
  })
  await signOut(page)

  await login(page, "member@example.com", "memberpass")
  await expect(page.getByRole("link", { name: "Users" })).toHaveCount(0)
  await openTasks(page)

  // The assignee column resolves names through GET /users, which is allowed
  // under Tasks view even though the member can no longer open the Users Page.
  const contractRow = await scrollRowIntoView(
    page,
    rowByText(page, "Author the OpenAPI contract")
  )
  await expect(contractRow.getByText("John Doe Admin")).toBeVisible()
})

test("a member lands on the first accessible Page when Dashboard is private", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")
  await setPageAccess(page, "dashboard", {
    accessMode: "private",
    admins: [{ type: "role", id: "rol_admin" }],
    permissions: [],
  })
  await signOut(page)

  await loginExpecting(page, "member@example.com", "memberpass", /^\/tasks$/)

  // The sidebar header title becomes non-link text when Dashboard is denied.
  const header = page.locator('[data-sidebar="header"]')
  await expect(header.getByRole("link", { name: "Dashboard" })).toHaveCount(0)
  await expect(header.getByText("Dashboard")).toBeVisible()

  // `/` resolves to the first accessible Page.
  await page.goto("/")
  await expect(page).toHaveURL(/\/tasks$/)
})

test("a member with no accessible Pages lands on the in-shell No-access page", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")
  for (const id of ["dashboard", "tasks", "users", "roles", "settings"]) {
    await setPageAccess(page, id, {
      accessMode: "private",
      admins: [{ type: "role", id: "rol_admin" }],
      permissions: [],
    })
  }
  await signOut(page)

  await loginExpecting(page, "member@example.com", "memberpass", /^\/$/)

  await expect(
    page.getByRole("heading", { name: "Access denied" })
  ).toBeVisible()
  await expect(
    page.getByText("You don't have access to this page.")
  ).toBeVisible()
  await expect(page.getByRole("link", { name: "Go to Profile" })).toBeVisible()

  // Both nav sections are empty and therefore hidden.
  await expect(page.getByText("Manage")).toHaveCount(0)
  await expect(page.getByText("Preferences")).toHaveCount(0)
})

test("an Administrator uses the Pages table and a Page admin cannot reach it", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")
  await setPageAccess(page, "tasks", {
    accessMode: "public",
    admins: [
      { type: "role", id: "rol_admin" },
      { type: "user", id: "usr_member" },
    ],
    permissions: [],
  })

  await page.getByRole("link", { name: "Pages" }).click()
  await expect(page).toHaveURL(/\/pages$/)
  await expect(page.getByRole("heading", { name: "Pages" })).toBeVisible()

  const table = page.getByRole("table")
  await expect(table).toBeVisible()
  for (const label of ["Dashboard", "Tasks", "Users", "Roles", "Settings"]) {
    await expect(table.getByRole("row", { name: new RegExp(label) })).toBeVisible()
  }
  await expect(page.locator("[data-active]").first()).toContainText("Pages")

  await page.getByRole("button", { name: "Manage access for Dashboard" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByRole("heading", { name: "Access settings" })
  ).toBeVisible()
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toBeHidden()

  await signOut(page)

  await loginExpecting(page, "member@example.com", "memberpass", /^\/dashboard$/)
  await expect(page.getByRole("link", { name: "Pages" })).toHaveCount(0)

  // A Page admin (not an Administrator) is never allowed into the ungoverned
  // Pages table; the URL stays and the generic No-access page renders.
  await page.goto("/pages")
  await expect(page).toHaveURL(/\/pages$/)
  await expect(
    page.getByRole("heading", { name: "Access denied" })
  ).toBeVisible()
})

test("the Settings header opens the shared access settings dialog", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")
  await page.getByRole("link", { name: "Settings" }).click()
  await expect(page).toHaveURL(/\/settings$/)

  await page.getByRole("button", { name: "Access settings" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByRole("heading", { name: "Access settings" })
  ).toBeVisible()

  await dialog.getByRole("combobox", { name: "Access mode" }).click()
  await page.getByRole("option", { name: "Private" }).click()
  await dialog.getByRole("button", { name: "Save" }).click()

  await expect(page.getByText("Access settings saved")).toBeVisible()
  await expect(dialog).toBeHidden()
})

test("Dashboard summary and Live stream work with Dashboard view but no Tasks view", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")
  await setPageAccess(page, "tasks", {
    accessMode: "private",
    admins: [{ type: "role", id: "rol_admin" }],
    permissions: [],
  })
  await signOut(page)

  await loginExpecting(page, "member@example.com", "memberpass", /^\/dashboard$/)

  await expect(page.getByRole("link", { name: "Tasks" })).toHaveCount(0)
  await expect(page.getByTestId("dashboard-kpi-total")).toBeVisible()
  // The Dashboard's live channel opens under Dashboard view even without Tasks
  // view, so the status pill leaves Connecting….
  await expect(page.getByRole("status")).toHaveText("Live")
})

test("empty sidebar sections are hidden", async ({ page }) => {
  await login(page, "admin@example.com", "adminpass")
  for (const id of ["tasks", "users", "roles", "settings"]) {
    await setPageAccess(page, id, {
      accessMode: "private",
      admins: [{ type: "role", id: "rol_admin" }],
      permissions: [],
    })
  }
  await signOut(page)

  await loginExpecting(page, "member@example.com", "memberpass", /^\/dashboard$/)

  await expect(page.getByText("Manage")).toHaveCount(0)
  await expect(page.getByText("Preferences")).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Tasks" })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0)
})
