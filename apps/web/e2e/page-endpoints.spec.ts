import { expect, test, type Page } from "@playwright/test"

import { login } from "./helpers"

/**
 * The `reports` fixture Page ships a component and a manifest in this build.
 * Creating and publishing it through the UI, then calling its claimed
 * endpoints with minted tokens, proves the View and Edit levels at the HTTP
 * boundary the browser mock serves (ADR-0028).
 *
 * Page changes are in-memory only, so this test never reloads the document
 * after creating the definition.
 */

async function openPages(page: Page) {
  await login(page, "admin@example.com", "adminpass")
  await page.getByRole("link", { name: "Pages" }).click()
  await expect(page).toHaveURL(/\/pages$/)
  await expect(page.getByRole("heading", { name: "Pages" })).toBeVisible()
}

async function createReportsPageThroughUi(page: Page) {
  await page.getByRole("button", { name: "New Page" }).click()
  const dialog = page.getByRole("dialog")
  await expect(
    dialog.getByRole("heading", { name: "Create Page" })
  ).toBeVisible()

  await dialog.getByLabel("English title").fill("Reports")
  await expect(dialog.getByLabel("Slug")).toHaveValue("reports")
  await dialog.getByRole("button", { name: "chart-bar" }).click()
  await dialog.getByRole("combobox", { name: "Section" }).click()
  await page.getByRole("option", { name: "Manage" }).click()
  await dialog.getByRole("button", { name: "Create Page" }).click()
  await expect(page.getByText("Page created")).toBeVisible()
  await expect(dialog).toBeHidden()
}

async function publishReportsPageThroughUi(page: Page) {
  await page.getByRole("button", { name: "Edit Reports" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("heading", { name: "Edit Page" })).toBeVisible()
  // Both artifacts are present, so publishing is available.
  await expect(
    dialog.getByText("This Page's component is not included in this build.")
  ).toHaveCount(0)
  await dialog.getByRole("button", { name: "Publish" }).click()
  await expect(page.getByText("Page published")).toBeVisible()
}

test("the reports fixture Page enforces its endpoint claims at the HTTP boundary", async ({
  page,
}) => {
  await openPages(page)
  await createReportsPageThroughUi(page)
  await publishReportsPageThroughUi(page)

  const results = await page.evaluate(async () => {
    const rawSession = sessionStorage.getItem("auth.session")
    const adminToken = rawSession
      ? ((JSON.parse(rawSession) as { token?: string }).token ?? null)
      : null
    if (adminToken === null) throw new Error("No administrator session token.")

    const bearer = (token: string | null) =>
      token === null ? {} : { authorization: `Bearer ${token}` }
    const jsonHeaders = (token: string | null) => ({
      "content-type": "application/json",
      ...bearer(token),
    })

    const loginFor = async (
      email: string,
      password: string
    ): Promise<string> => {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password }),
      })
      if (!response.ok) throw new Error(`Login failed for ${email}.`)
      const body = (await response.json()) as { accessToken?: string }
      if (!body.accessToken) throw new Error(`No token for ${email}.`)
      return body.accessToken
    }

    // Member keeps the View grant; Bob's Manager Role carries Edit.
    const configure = await fetch("/api/pages/reports", {
      method: "PUT",
      headers: jsonHeaders(adminToken),
      body: JSON.stringify({
        accessMode: "private",
        admins: [{ type: "role", id: "rol_admin" }],
        permissions: [
          { type: "role", id: "rol_member", level: "view" },
          { type: "role", id: "rol_manager", level: "edit" },
        ],
      }),
    })

    const memberToken = await loginFor("member@example.com", "memberpass")
    const bobToken = await loginFor("bob@example.com", "bobpass")

    const status = async (
      path: string,
      token: string | null,
      method = "GET"
    ): Promise<number> =>
      (
        await fetch(path, {
          method,
          headers: bearer(token),
        })
      ).status

    return {
      configure: configure.status,
      anonymousSummary: await status("/api/reports/summary", null),
      anonymousRefresh: await status("/api/reports/refresh", null, "POST"),
      memberSummary: await status("/api/reports/summary", memberToken),
      memberRefresh: await status("/api/reports/refresh", memberToken, "POST"),
      bobSummary: await status("/api/reports/summary", bobToken),
      bobRefresh: await status("/api/reports/refresh", bobToken, "POST"),
      adminSummary: await status("/api/reports/summary", adminToken),
      adminRefresh: await status("/api/reports/refresh", adminToken, "POST"),
    }
  })

  expect(results).toEqual({
    configure: 200,
    anonymousSummary: 401,
    anonymousRefresh: 401,
    memberSummary: 200,
    memberRefresh: 403,
    bobSummary: 200,
    bobRefresh: 200,
    adminSummary: 200,
    adminRefresh: 200,
  })
})
