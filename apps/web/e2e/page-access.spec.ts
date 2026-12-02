import { expect, test, type ConsoleMessage, type Page } from "@playwright/test"

import {
  findConsoleEvent,
  login,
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

/**
 * Mints a bearer token for the seeded Administrator through the mock login
 * endpoint. The mock API authorises on the token, not the UI session, so a test
 * can change Page settings while a member is signed in. The worker is probed
 * first because a fetch made right after a document load can escape it.
 */
async function administratorAccessToken(page: Page): Promise<string> {
  return page.evaluate(async () => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const probe = await fetch("/api/pages")
      const contentType = probe.headers.get("content-type") ?? ""
      if (probe.status !== 404 && contentType.includes("application/json")) {
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "admin@example.com",
        password: "adminpass",
      }),
    })
    if (!response.ok) {
      throw new Error(`Administrator login failed: ${response.status}`)
    }
    const body = (await response.json()) as { accessToken: string }
    return body.accessToken
  })
}

/**
 * Waits until the shared Pages query has resolved for the signed-in User.
 * Tasks is public in the seeds, so its nav link is a stable readiness signal;
 * mutating access before the query settles would skip the focus refetch.
 */
async function waitForAccessSnapshot(page: Page) {
  await expect(page.getByRole("link", { name: "Tasks" })).toBeVisible()
}

/**
 * Changes a Page's access settings as an Administrator without reloading the
 * document. Page definitions are deliberately not persisted in the mock
 * (ADR-0028), so a full reload would reseed them; tests therefore sign in as
 * the User under test first and apply the change in that same session.
 */
async function setPageAccessAsAdmin(page: Page, pageId: string, body: unknown) {
  const token = await administratorAccessToken(page)
  await page.evaluate(
    async ({ id, settings, bearer }) => {
      const response = await fetch(`/api/pages/${id}`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${bearer}`,
        },
        body: JSON.stringify(settings),
      })
      if (!response.ok) {
        throw new Error(`Failed to set Page access: ${response.status}`)
      }
    },
    { id: pageId, settings: body, bearer: token }
  )

  // Page changes are not Live events; the shared Pages query refetches when the
  // tab becomes visible again (TanStack Query's focus manager), which is the
  // "next fetch" contract without reloading the document.
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
}

/**
 * Navigates with the History API so React Router updates in place. A
 * `page.goto` would reload the document and silently reseed the Page store.
 */
async function navigateClientSide(page: Page, path: string) {
  await page.evaluate((nextPath) => {
    window.history.pushState({}, "", nextPath)
    window.dispatchEvent(new PopStateEvent("popstate"))
  }, path)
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
  await login(page, "member@example.com", "memberpass")
  await waitForAccessSnapshot(page)
  await setPageAccessAsAdmin(page, "tasks", {
    accessMode: "private",
    admins: [{ type: "role", id: "rol_admin" }],
    permissions: [],
  })

  // Wait for the access query to resolve, then prove Tasks is filtered out
  // while other viewable Pages remain.
  await expect(page.getByRole("link", { name: "Users" })).toBeVisible()
  await expect(page.getByRole("link", { name: "Tasks" })).toHaveCount(0)

  // Direct URL entry renders the in-shell No-access page at the same URL.
  await navigateClientSide(page, "/tasks")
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
  await login(page, "member@example.com", "memberpass")
  await waitForAccessSnapshot(page)
  await setPageAccessAsAdmin(page, "tasks", {
    accessMode: "private",
    admins: [{ type: "role", id: "rol_admin" }],
    permissions: [{ type: "role", id: "rol_member", level: "view" }],
  })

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
  // Sign in as the member, then make them a Page admin of Tasks alongside the
  // seeded Administrator Role entry.
  await login(page, "member@example.com", "memberpass")
  await waitForAccessSnapshot(page)
  await setPageAccessAsAdmin(page, "tasks", {
    accessMode: "public",
    admins: [
      { type: "role", id: "rol_admin" },
      { type: "user", id: "usr_member" },
    ],
    permissions: [],
  })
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

test("the home route falls back to the first accessible Page when Dashboard is private", async ({
  page,
}) => {
  await login(page, "member@example.com", "memberpass")
  await waitForAccessSnapshot(page)
  await setPageAccessAsAdmin(page, "dashboard", {
    accessMode: "private",
    admins: [{ type: "role", id: "rol_admin" }],
    permissions: [],
  })

  // The header follows the resolved home destination: Dashboard is denied, so
  // Tasks becomes the header Page and links to `/`.
  const header = page.locator('[data-sidebar="header"]')
  await expect(header.getByRole("link", { name: "Tasks" })).toHaveAttribute(
    "href",
    "/"
  )
  await expect(header.getByText("Dashboard")).toHaveCount(0)

  // `/` resolves to the first accessible Page.
  await navigateClientSide(page, "/")
  await expect(page).toHaveURL(/\/tasks$/)
})

test("a member with no accessible Pages lands on the in-shell No-access page", async ({
  page,
}) => {
  await login(page, "member@example.com", "memberpass")
  await waitForAccessSnapshot(page)
  for (const id of ["dashboard", "tasks", "users", "roles", "settings"]) {
    await setPageAccessAsAdmin(page, id, {
      accessMode: "private",
      admins: [{ type: "role", id: "rol_admin" }],
      permissions: [],
    })
  }

  // Wait for the final refetch to apply before resolving `/`; otherwise the
  // home rule could navigate to a Page that is about to become inaccessible.
  await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0)
  await expect(page.getByText("Manage")).toHaveCount(0)
  await expect(page.getByText("Preferences")).toHaveCount(0)
  // With no accessible Page the home header has no destination to link to.
  await expect(
    page.locator('[data-sidebar="header"]').getByRole("link")
  ).toHaveCount(0)

  await navigateClientSide(page, "/")

  await expect(
    page.getByRole("heading", { name: "Access denied" })
  ).toBeVisible()
  await expect(
    page.getByText("You don't have access to this page.")
  ).toBeVisible()
  await expect(page.getByRole("link", { name: "Go to Profile" })).toBeVisible()
})

test("an Administrator sees every Page and its implementation state in the Pages table", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")

  await page.getByRole("link", { name: "Pages" }).click()
  await expect(page).toHaveURL(/\/pages$/)
  await expect(page.getByRole("heading", { name: "Pages" })).toBeVisible()

  const table = page.getByRole("table")
  await expect(table).toBeVisible()
  for (const label of ["Dashboard", "Tasks", "Users", "Roles", "Settings"]) {
    await expect(
      table.getByRole("row", { name: new RegExp(label) })
    ).toBeVisible()
  }
  await expect(page.locator("[data-active]").first()).toContainText("Pages")

  // The table reports lifecycle, implementation availability, and access.
  const tasksRow = table.getByRole("row", { name: /Tasks/ })
  await expect(tasksRow.getByText("Published")).toBeVisible()
  await expect(tasksRow.getByText("Component: Available")).toBeVisible()
  await expect(tasksRow.getByText("Manifest: Available")).toBeVisible()
  await expect(tasksRow.getByText("Public")).toBeVisible()
  const usersRow = table.getByRole("row", { name: /Users/ })
  // System Pages have no Page manifest; the table reports their static guards
  // instead of a missing component or manifest.
  await expect(usersRow.getByText("System guards")).toBeVisible()
  await expect(usersRow.getByText(/Manifest:/)).toHaveCount(0)

  await page
    .getByRole("button", { name: "Manage access for Dashboard" })
    .click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByRole("heading", { name: "Access settings" })
  ).toBeVisible()
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toBeHidden()
})

test("an Administrator creates a Draft Page and previews the not-implemented surface", async ({
  page,
}) => {
  const messages: ConsoleMessage[] = []
  page.on("console", (message) => messages.push(message))

  await login(page, "admin@example.com", "adminpass")
  await page.getByRole("link", { name: "Pages" }).click()
  await expect(page).toHaveURL(/\/pages$/)

  await page.getByRole("button", { name: "New Page" }).click()
  const dialog = page.getByRole("dialog")
  await expect(
    dialog.getByRole("heading", { name: "Create Page" })
  ).toBeVisible()

  // The slug is derived from the English title until the user edits it.
  await dialog.getByLabel("English title").fill("Example")
  await expect(dialog.getByLabel("Slug")).toHaveValue("example")
  await dialog.getByRole("button", { name: "file-text" }).click()
  await dialog.getByRole("button", { name: "Create Page" }).click()

  await expect(page.getByText("Page created")).toBeVisible()
  await expect(dialog).toBeHidden()

  // The new Draft appears in the Administrator's table immediately.
  const table = page.getByRole("table")
  const row = table.getByRole("row", { name: /Example/ })
  await expect(row).toBeVisible()
  await expect(row.getByText("Draft")).toBeVisible()

  // It never appears in navigation.
  await expect(page.getByRole("link", { name: "Example" })).toHaveCount(0)

  // Direct URL preview: the definition exists, but this build ships no
  // component or manifest for `example`, so the in-shell not-implemented
  // surface renders rather than No-access.
  await navigateClientSide(page, "/example")
  await expect(page).toHaveURL(/\/example$/)
  await expect(
    page.getByRole("heading", { name: "Not implemented yet" })
  ).toBeVisible()
  await expect(page.getByText(/not included in this build/)).toBeVisible()

  // The Business event carries only the Page id (ids and enums only).
  await expect
    .poll(
      async () => (await findConsoleEvent(messages, "page.created"))?.data
    )
    .toEqual({ pageId: "example" })
})

test("a regular User gets the in-shell No-access page for a draft created by an Administrator", async ({
  page,
}) => {
  // Sign in as the regular User first: Page changes are not persisted, so the
  // draft is created through the mock API inside this same document.
  await login(page, "member@example.com", "memberpass")
  await waitForAccessSnapshot(page)

  const token = await administratorAccessToken(page)
  await page.evaluate(
    async ({ bearer }) => {
      const response = await fetch("/api/pages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${bearer}`,
        },
        body: JSON.stringify({
          slug: "example",
          title: { en: "Example" },
          description: null,
          icon: "file-text",
          section: null,
          order: 0,
          accessMode: "public",
          admins: [],
          permissions: [],
        }),
      })
      if (!response.ok) {
        throw new Error(`Failed to create the Page: ${response.status}`)
      }
    },
    { bearer: token }
  )

  // Page changes are not Live events; this refetches the shared snapshot
  // without reloading the document (which would reseed the mock).
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  await expect(page.getByRole("link", { name: "Example" })).toHaveCount(0)

  await navigateClientSide(page, "/example")
  await expect(page).toHaveURL(/\/example$/)
  await expect(
    page.getByRole("heading", { name: "Access denied" })
  ).toBeVisible()
  await expect(
    page.getByText("You don't have access to this page.")
  ).toBeVisible()
})

test("a Page admin reaches /pages and sees only the Pages they administer", async ({
  page,
}) => {
  // Sign in as the target User first: Page definitions are not persisted, so a
  // full reload would reseed them. The settings are applied in this document.
  await login(page, "member@example.com", "memberpass")
  await waitForAccessSnapshot(page)
  await setPageAccessAsAdmin(page, "tasks", {
    accessMode: "public",
    admins: [
      { type: "role", id: "rol_admin" },
      { type: "user", id: "usr_member" },
    ],
    permissions: [],
  })

  // The shared snapshot refetch adds the Pages entry to Manage.
  const pagesLink = page.getByRole("link", { name: "Pages" })
  await expect(pagesLink).toBeVisible()
  await pagesLink.click()
  await expect(page).toHaveURL(/\/pages$/)
  await expect(page.getByRole("heading", { name: "Pages" })).toBeVisible()

  // Only the administered Page, even though the snapshot also carries the
  // published Pages they can merely view for navigation.
  const table = page.getByRole("table")
  await expect(table.getByRole("row", { name: /Tasks/ })).toBeVisible()
  for (const label of ["Dashboard", "Users", "Roles", "Settings"]) {
    await expect(
      table.getByRole("row", { name: new RegExp(label) })
    ).toHaveCount(0)
  }

  // No Administrator-only creation, deletion, or Home controls render.
  await expect(
    page.getByRole("button", { name: /new page/i })
  ).toHaveCount(0)
  await expect(page.getByRole("button", { name: /delete/i })).toHaveCount(0)
  await expect(
    page.getByRole("button", { name: /set as home|home page/i })
  ).toHaveCount(0)

  // The administered Page keeps its access action.
  await expect(
    page.getByRole("button", { name: "Manage access for Tasks" })
  ).toBeVisible()
})

test("an ordinary User is denied /pages and has no Pages entry", async ({
  page,
}) => {
  await login(page, "bob@example.com", "bobpass")

  await expect(page.getByRole("link", { name: "Pages" })).toHaveCount(0)

  await page.goto("/pages")
  await expect(page).toHaveURL(/\/pages$/)
  await expect(
    page.getByRole("heading", { name: "Access denied" })
  ).toBeVisible()
  await expect(
    page.getByText("You don't have access to this page.")
  ).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)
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
  await login(page, "member@example.com", "memberpass")
  await waitForAccessSnapshot(page)
  await setPageAccessAsAdmin(page, "tasks", {
    accessMode: "private",
    admins: [{ type: "role", id: "rol_admin" }],
    permissions: [],
  })

  await expect(page.getByRole("link", { name: "Tasks" })).toHaveCount(0)
  await expect(page.getByTestId("dashboard-kpi-total")).toBeVisible()
  // The Dashboard's live channel opens under Dashboard view even without Tasks
  // view, so the status pill leaves Connecting….
  await expect(page.getByRole("status")).toHaveText("Live")
})

test("empty sidebar sections are hidden", async ({ page }) => {
  await login(page, "member@example.com", "memberpass")
  await waitForAccessSnapshot(page)
  for (const id of ["tasks", "users", "roles", "settings"]) {
    await setPageAccessAsAdmin(page, id, {
      accessMode: "private",
      admins: [{ type: "role", id: "rol_admin" }],
      permissions: [],
    })
  }

  await expect(page.getByText("Manage")).toHaveCount(0)
  await expect(page.getByText("Preferences")).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Tasks" })).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0)
})
