import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test, type ConsoleMessage, type Page } from "@playwright/test"
import Papa from "papaparse"

import {
  findConsoleEvent,
  loginToTasks,
  rowByText,
  scrollRowIntoView,
} from "./helpers"

const EXPORT_COLUMNS = [
  "id",
  "title",
  "description",
  "status",
  "priority",
  "assignee",
  "dueDate",
]

type ExportedRow = Record<string, string>

/** A path to one of the CSV files this spec uploads to the hidden input. */
function fixturePath(name: string): string {
  return new URL(`./fixtures/${name}`, import.meta.url).pathname
}

/** Open the Import dialog and hand a file path to its hidden file input. */
async function chooseCsvPath(page: Page, path: string) {
  const [fileChooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Choose CSV file" }).click(),
  ])
  await fileChooser.setFiles(path)
}

async function chooseCsv(page: Page, name: string) {
  await chooseCsvPath(page, fixturePath(name))
}

/** Wait for the filtered table and export its rows as parsed CSV. */
async function exportCurrentView(page: Page): Promise<{
  rows: ExportedRow[]
  text: string
}> {
  const downloadPromise = page.waitForEvent("download")
  await page.getByRole("button", { name: "Export", exact: true }).click()
  const download = await downloadPromise

  const path = await download.path()
  if (!path) throw new Error("Export download had no local path")

  // `useExport` writes a UTF-8 BOM; drop it before reading the header.
  const text = (await readFile(path, "utf8")).replace(/^\uFEFF/, "")
  const parsed = Papa.parse<ExportedRow>(text, {
    header: true,
    skipEmptyLines: true,
  })
  if (parsed.errors.length > 0) {
    throw new Error(
      `Export was not valid CSV: ${JSON.stringify(parsed.errors)}`
    )
  }
  return { rows: parsed.data, text }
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

  await loginToTasks(page, "admin@example.com", "adminpass")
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

  // #110 previews only: one Import preview request and cancelling writes nothing.
  expect(importRequests).toHaveLength(1)
  expect(JSON.parse(importRequests[0]!)).toMatchObject({ dryRun: true })

  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toBeHidden()
  expect(importRequests).toHaveLength(1)
})

test("member sees the Import action under the seeded public Tasks Page", async ({
  page,
}) => {
  await loginToTasks(page, "member@example.com", "memberpass")

  await expect(
    page.getByRole("button", { name: "Export", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("button", { name: "Import", exact: true })
  ).toBeVisible()
})

test("an unknown header is rejected before any request", async ({ page }) => {
  const importRequests = recordImportRequests(page)

  await loginToTasks(page, "admin@example.com", "adminpass")
  await page.getByRole("button", { name: "Import", exact: true }).click()

  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await chooseCsv(page, "import-unknown-header.csv")

  await expect(dialog.getByRole("alert")).toHaveText('Unknown column "nope".')
  // The client rejects the file before it reaches the endpoint: no Import
  // preview and no write request is sent.
  expect(importRequests).toHaveLength(0)
})

test("duplicate ids in one file are both rejected by the server", async ({
  page,
}) => {
  const importRequests = recordImportRequests(page)

  await loginToTasks(page, "admin@example.com", "adminpass")
  await page.getByRole("button", { name: "Import", exact: true }).click()

  const dialog = page.getByRole("dialog")
  await chooseCsv(page, "import-duplicate-id.csv")

  // The server rejects every occurrence: neither row may win a merge order.
  await expect(dialog.getByText("0 to create")).toBeVisible()
  await expect(dialog.getByText("0 to update")).toBeVisible()
  await expect(dialog.getByText("2 invalid")).toBeVisible()

  const invalidRows = dialog.getByRole("table").getByRole("row")
  await expect(invalidRows).toHaveCount(3) // header + the two duplicate rows
  await expect(invalidRows.nth(1)).toContainText("2")
  await expect(invalidRows.nth(1)).toContainText(
    "The id appears more than once in the file."
  )
  await expect(invalidRows.nth(2)).toContainText("3")
  await expect(invalidRows.nth(2)).toContainText(
    "The id appears more than once in the file."
  )

  // Nothing valid to write, so the primary action is disabled; the preview is
  // the only request.
  await expect(
    dialog.getByRole("button", { name: "Import 0 valid rows" })
  ).toBeDisabled()
  expect(importRequests).toHaveLength(1)
  expect(JSON.parse(importRequests[0]!)).toMatchObject({ dryRun: true })
})

test("applying a mixed file updates the valid row and reports the failed row by line", async ({
  page,
}) => {
  const messages: ConsoleMessage[] = []
  page.on("console", (message) => messages.push(message))
  const importRequests = recordImportRequests(page)

  await loginToTasks(page, "admin@example.com", "adminpass")
  await page.getByRole("button", { name: "Import", exact: true }).click()

  const dialog = page.getByRole("dialog")
  await chooseCsv(page, "import-apply-partial.csv")

  // One existing id updates; the row with an unknown Assignee is invalid.
  await expect(dialog.getByText("0 to create")).toBeVisible()
  await expect(dialog.getByText("1 to update")).toBeVisible()
  await expect(dialog.getByText("1 invalid")).toBeVisible()

  await dialog.getByRole("button", { name: "Import 1 valid rows" }).click()

  // The result reports the counts and the Row failure by its file line.
  await expect(dialog.getByText("1 updated", { exact: true })).toBeVisible()
  await expect(dialog.getByText("1 failed", { exact: true })).toBeVisible()
  const failureTable = dialog.getByRole("table")
  await expect(failureTable.getByRole("row")).toHaveCount(2) // header + failure
  await expect(failureTable.getByText("3")).toBeVisible()
  await expect(
    failureTable.getByText("No user matches this email.")
  ).toBeVisible()

  // The partial Import is notified with every Row failure in the description.
  await expect(
    page.getByText("Imported: 0 created, 1 updated, 1 failed")
  ).toBeVisible()
  await expect(
    page.getByText("Line 3: No user matches this email.")
  ).toBeVisible()

  // The write sent every previewed row in apply mode.
  expect(importRequests).toHaveLength(2)
  expect(JSON.parse(importRequests[0]!)).toMatchObject({ dryRun: true })
  expect(JSON.parse(importRequests[1]!)).toMatchObject({ dryRun: false })

  await dialog.getByRole("button", { name: "Done" }).click()
  await expect(dialog).toBeHidden()

  // The list refetched: the valid update is visible in the table.
  await page
    .getByLabel("Search tasks")
    .fill("Author the OpenAPI contract (imported)")
  const updated = rowByText(page, "Author the OpenAPI contract (imported)")
  await scrollRowIntoView(page, updated)
  await expect(updated).toBeVisible()

  await expect
    .poll(async () => (await findConsoleEvent(messages, "task.imported"))?.data)
    .toEqual({ created: 0, updated: 1, failed: 1 })
})

test("an exported task edited and imported back updates the task", async ({
  page,
}) => {
  const directory = await mkdtemp(join(tmpdir(), "tasks-import-round-trip-"))
  const file = join(directory, "tasks.csv")

  try {
    await loginToTasks(page, "admin@example.com", "adminpass")

    // Narrow the view to one stable Task so the round trip stays small.
    await page.getByLabel("Search tasks").fill("Build the MSW mock")
    await expect(page).toHaveURL(/[?&]q=/)
    const row = rowByText(page, "Build the MSW mock")
    await expect(row).toBeVisible()

    const exported = await exportCurrentView(page)
    expect(exported.rows).toHaveLength(1)
    const original = exported.rows[0]!
    expect(Object.keys(original)).toEqual(EXPORT_COLUMNS)
    expect(original.id).toBeTruthy()

    // Edit the downloaded file in this process, as a spreadsheet user would.
    const edited = exported.rows.map((exportedRow) => ({
      ...exportedRow,
      title: `${exportedRow.title} (round trip)`,
    }))
    await writeFile(
      file,
      Papa.unparse(edited, { columns: EXPORT_COLUMNS, header: true }),
      "utf8"
    )

    await page.getByRole("button", { name: "Import", exact: true }).click()
    const dialog = page.getByRole("dialog")
    await chooseCsvPath(page, file)

    await expect(dialog.getByText("0 to create")).toBeVisible()
    await expect(dialog.getByText("1 to update")).toBeVisible()
    await dialog.getByRole("button", { name: "Import 1 valid rows" }).click()
    await expect(dialog.getByText("1 updated", { exact: true })).toBeVisible()
    await dialog.getByRole("button", { name: "Done" }).click()
    await expect(dialog).toBeHidden()

    // The filtered view still matches the edited title, now updated in the list.
    const updated = rowByText(page, "Build the MSW mock (round trip)")
    await scrollRowIntoView(page, updated)
    await expect(updated).toBeVisible()
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
