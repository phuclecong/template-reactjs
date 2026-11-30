import { expect, test, type Page } from "@playwright/test"

import { login } from "./helpers"

/** A path to one of the CSV files this spec uploads to the hidden input. */
function fixturePath(name: string): string {
  return new URL(`./fixtures/${name}`, import.meta.url).pathname
}

async function openTasks(page: Page) {
  await page
    .locator('[data-sidebar="menu-button"]', { hasText: "Tasks" })
    .click()
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(page.getByRole("table")).toBeVisible()
}

async function loginAs(page: Page, email: string, password: string) {
  await login(page, email, password)
  await openTasks(page)
}

/** Open the Import dialog and hand a fixture to its hidden file input. */
async function chooseCsv(page: Page, name: string) {
  const [fileChooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Choose CSV file" }).click(),
  ])
  await fileChooser.setFiles(fixturePath(name))
}

/** Every POST body sent to the import endpoint during the test. */
function recordImportRequests(page: Page): string[] {
  const bodies: string[] = []
  page.on("request", (request) => {
    if (request.url().includes("/api/tasks/import")) {
      bodies.push(request.postData() ?? "")
    }
  })
  return bodies
}

test("admin preview shows create/update/invalid counts and only invalid rows", async ({
  page,
}) => {
  const importRequests = recordImportRequests(page)

  await loginAs(page, "admin@example.com", "adminpass")
  await page.getByRole("button", { name: "Import", exact: true }).click()

  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await chooseCsv(page, "import-preview.csv")

  await expect(dialog.getByText("1 to create")).toBeVisible()
  await expect(dialog.getByText("1 to update")).toBeVisible()
  await expect(dialog.getByText("2 invalid")).toBeVisible()

  // The preview table lists only the invalid rows, each by its file line and
  // a translated reason. Valid rows (lines 2 and 3) are absent.
  const invalidRows = dialog.getByRole("table").getByRole("row")
  await expect(invalidRows).toHaveCount(3) // header + two invalid rows
  await expect(invalidRows.nth(1)).toContainText("4")
  await expect(invalidRows.nth(1)).toContainText("The status is not valid.")
  await expect(invalidRows.nth(2)).toContainText("5")
  await expect(invalidRows.nth(2)).toContainText("No user matches this email.")
  await expect(invalidRows.nth(1)).not.toContainText("2")
  await expect(invalidRows.nth(2)).not.toContainText("3")

  const primary = dialog.getByRole("button", {
    name: "Import 2 valid rows",
  })
  await expect(primary).toBeEnabled()

  // #110 previews only: one dry-run request and cancelling writes nothing.
  expect(importRequests).toHaveLength(1)
  expect(JSON.parse(importRequests[0]!)).toMatchObject({ dryRun: true })

  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toBeHidden()
  expect(importRequests).toHaveLength(1)
})

test("member sees no Import action", async ({ page }) => {
  await loginAs(page, "member@example.com", "memberpass")

  await expect(
    page.getByRole("button", { name: "Export", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("button", { name: "Import", exact: true })
  ).toHaveCount(0)
})

test("an unknown header is rejected before any request", async ({ page }) => {
  const importRequests = recordImportRequests(page)

  await loginAs(page, "admin@example.com", "adminpass")
  await page.getByRole("button", { name: "Import", exact: true }).click()

  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await chooseCsv(page, "import-unknown-header.csv")

  await expect(dialog.getByRole("alert")).toHaveText('Unknown column "nope".')
  // The client rejects the file before it reaches the endpoint: no dry run and
  // no write request is sent.
  expect(importRequests).toHaveLength(0)
})
