import { readFile } from "node:fs/promises"
import {
  expect,
  test,
  type ConsoleMessage,
  type Download,
  type Page,
} from "@playwright/test"
import Papa from "papaparse"

import { login, tableRows } from "./helpers"

type ConsoleEntry = {
  kind?: string
  event?: string
  data?: Record<string, unknown>
}

type ExportedRow = Record<string, string>

const HEADER = "id,title,description,status,priority,assignee,dueDate"

const EXPORT_COLUMNS = [
  "id",
  "title",
  "description",
  "status",
  "priority",
  "assignee",
  "dueDate",
]

async function findEvent(
  messages: ConsoleMessage[],
  event: string
): Promise<ConsoleEntry | undefined> {
  for (const message of messages) {
    const value = await message
      .args()[0]
      ?.jsonValue()
      .catch(() => undefined)
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      (value as ConsoleEntry).kind === "event" &&
      (value as ConsoleEntry).event === event
    ) {
      return value as ConsoleEntry
    }
  }
  return undefined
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

/** The current table total, read from the pagination footer summary. */
async function tableTotal(page: Page): Promise<number> {
  const summary = page
    .locator('[data-slot="table-footer"]')
    .getByText(/^\d+ tasks$/)
  await expect(summary).toBeVisible()
  const match = (await summary.textContent())?.match(/^(\d+)/)
  if (!match) throw new Error("Could not read the table total")
  return Number(match[1])
}

/**
 * Apply a search term and wait for both the URL and the filtered rows. The
 * seed terms used here match only Tasks past the first page of the unfiltered
 * table, so a visible match means the filtered query has settled.
 */
async function searchTasks(page: Page, term: string) {
  await page.getByLabel("Search tasks").fill(term)
  await expect(page).toHaveURL(new RegExp(`[?&]q=${term}(?:&|$)`))
  await expect(tableRows(page).filter({ hasText: term }).first()).toBeVisible()
}

/** Click Export and return the parsed CSV of the downloaded file. */
async function exportCsv(page: Page): Promise<{
  download: Download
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
  return { download, rows: parsed.data, text }
}

test("export downloads the filtered view with the seven-column header", async ({
  page,
}) => {
  const messages: ConsoleMessage[] = []
  page.on("console", (message) => messages.push(message))

  await loginAs(page, "admin@example.com", "adminpass")
  await searchTasks(page, "flaky")

  const total = await tableTotal(page)
  expect(total).toBeGreaterThan(0)
  expect(total).toBeLessThan(30)

  const { download, rows, text } = await exportCsv(page)

  expect(download.suggestedFilename()).toBe("tasks.csv")
  expect(text.split("\r\n")[0]).toBe(HEADER)
  expect(rows).toHaveLength(total)
  for (const row of rows) {
    // The filtered view, not the whole table.
    expect(row.title.toLowerCase()).toContain("flaky")
    expect(Object.keys(row)).toEqual(EXPORT_COLUMNS)
    // Assignees are emails, not ids; unassigned Tasks export an empty cell.
    if (row.assignee) expect(row.assignee).toMatch(/^[^@\s]+@[^@\s]+$/)
  }
  expect(rows.some((row) => row.assignee === "admin@example.com")).toBe(true)

  await expect(page.getByText(`Exported ${total} tasks`)).toBeVisible()
  await expect
    .poll(async () => (await findEvent(messages, "task.exported"))?.data)
    .toEqual({ count: total })
})

test("export includes every matching Task, not just the visible page", async ({
  page,
}) => {
  await loginAs(page, "admin@example.com", "adminpass")

  // The unfiltered table is paginated; the export must still reach every row.
  const total = await tableTotal(page)
  expect(total).toBeGreaterThan(30)

  const { rows } = await exportCsv(page)

  expect(rows).toHaveLength(total)
})

test("export follows the current sort order", async ({ page }) => {
  await loginAs(page, "admin@example.com", "adminpass")
  await searchTasks(page, "release")

  await page.getByRole("button", { name: "Title", exact: true }).click()
  await expect(page).toHaveURL(/[?&]order=desc\b/)

  const { rows } = await exportCsv(page)
  const titles = rows.map((row) => row.title)
  expect(titles.length).toBeGreaterThan(1)
  expect(titles).toEqual([...titles].sort((a, b) => b.localeCompare(a)))
})

test("every authenticated user can export the task view", async ({ page }) => {
  await loginAs(page, "member@example.com", "memberpass")
  await searchTasks(page, "release")

  await expect(
    page.getByRole("button", { name: "Export", exact: true })
  ).toBeVisible()

  const total = await tableTotal(page)
  const { rows } = await exportCsv(page)

  expect(rows).toHaveLength(total)
  await expect(page.getByText(`Exported ${total} tasks`)).toBeVisible()
})
