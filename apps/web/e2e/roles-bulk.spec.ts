import { expect, test, type ConsoleMessage, type Page } from "@playwright/test"

import {
  expectLogicalRowCount,
  login,
  rowByText,
  scrollRowIntoView,
} from "./helpers"

type ConsoleEntry = {
  kind?: string
  event?: string
  data?: Record<string, unknown>
}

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

async function openRoles(page: Page) {
  await page.getByRole("link", { name: "Roles" }).click()
  await expect(page).toHaveURL(/\/roles/)
  await expect(page.getByRole("table")).toBeVisible()
}

async function loginAsAdmin(page: Page) {
  await login(page, "admin@example.com", "adminpass")
  await openRoles(page)
}

function bulkBar(page: Page) {
  return page.getByRole("region", { name: "Bulk actions" })
}

function selectAllCheckbox(page: Page) {
  return page.getByRole("checkbox", {
    name: "Select all roles on this page",
  })
}

function rowCheckbox(page: Page, title: string) {
  return page.getByRole("checkbox", { name: `Select ${title}` })
}

test("the header checkbox selects the current page and clears when the filter changes", async ({
  page,
}) => {
  await loginAsAdmin(page)

  // The seeded catalogue fits on one page; the header checkbox scopes the
  // selection to every row on it.
  await expectLogicalRowCount(page, 8)
  await expect(selectAllCheckbox(page)).toBeVisible()
  await expect(bulkBar(page)).toHaveCount(0)

  await selectAllCheckbox(page).click()
  await expect(selectAllCheckbox(page)).toBeChecked()
  await expect(page.getByText("8 selected", { exact: true })).toBeVisible()
  await expect(bulkBar(page)).toBeVisible()

  await expect(rowCheckbox(page, "Member")).toBeChecked()
  await scrollRowIntoView(page, rowByText(page, "Manager"))
  await expect(rowCheckbox(page, "Manager")).toBeChecked()

  // Changing the filter clears the selection and re-scopes the header checkbox.
  await page
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("manager")
  await expect(bulkBar(page)).toHaveCount(0)
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0)
  await expect(page.getByText("1 roles", { exact: true })).toBeVisible()
})

test("bulk edit changes only the status and leaves untouched descriptions intact", async ({
  page,
}) => {
  await loginAsAdmin(page)

  // Designer is active and has a description; Writer is inactive and has a
  // description. Changing only the status must not touch either description
  // (the payload carries only dirty fields).
  await scrollRowIntoView(page, rowByText(page, "Designer"))
  await rowCheckbox(page, "Designer").click()
  await scrollRowIntoView(page, rowByText(page, "Writer"))
  await rowCheckbox(page, "Writer").click()
  await expect(page.getByText("2 selected", { exact: true })).toBeVisible()

  await bulkBar(page).getByRole("button", { name: "Edit", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByRole("heading", { name: "Edit 2 roles" })
  ).toBeVisible()

  await dialog.getByLabel("Status", { exact: true }).click()
  await page.getByRole("option", { name: "Active", exact: true }).click()
  await dialog.getByRole("button", { name: "Apply changes" }).click()

  await expect(
    page.getByText("Roles updated: 2", { exact: true })
  ).toBeVisible()
  await expect(bulkBar(page)).toHaveCount(0)

  const designerRow = await scrollRowIntoView(page, rowByText(page, "Designer"))
  const writerRow = await scrollRowIntoView(page, rowByText(page, "Writer"))
  await expect(designerRow.getByText("Active", { exact: true })).toBeVisible()
  await expect(writerRow.getByText("Active", { exact: true })).toBeVisible()
  await expect(
    designerRow.getByText("Shapes the product visual and interaction design.", {
      exact: true,
    })
  ).toBeVisible()
  await expect(
    writerRow.getByText("Produces documentation and user-facing content.", {
      exact: true,
    })
  ).toBeVisible()
  await expect(designerRow).toContainText("Designer")
  await expect(writerRow).toContainText("Writer")
})

test("bulk edit can clear a description and sends null", async ({ page }) => {
  await loginAsAdmin(page)

  await scrollRowIntoView(page, rowByText(page, "Designer"))
  await rowCheckbox(page, "Designer").click()
  await bulkBar(page).getByRole("button", { name: "Edit", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()

  await dialog
    .getByRole("button", { name: "Clear description", exact: true })
    .click()
  await expect(
    dialog.getByText("The description will be cleared.", { exact: true })
  ).toBeVisible()
  await dialog.getByRole("button", { name: "Apply changes" }).click()

  await expect(
    page.getByText("Roles updated: 1", { exact: true })
  ).toBeVisible()

  const row = await scrollRowIntoView(page, rowByText(page, "Designer"))
  await expect(row).toContainText("Designer")
  await expect(row).not.toContainText(
    "Shapes the product visual and interaction design."
  )
})

test("bulk delete asks for confirmation and removes the selected roles", async ({
  page,
}) => {
  await loginAsAdmin(page)

  await scrollRowIntoView(page, rowByText(page, "Developer"))
  await rowCheckbox(page, "Developer").click()
  await scrollRowIntoView(page, rowByText(page, "Tester"))
  await rowCheckbox(page, "Tester").click()
  await expect(page.getByText("2 selected", { exact: true })).toBeVisible()

  await bulkBar(page)
    .getByRole("button", { name: "Delete", exact: true })
    .click()
  const dialog = page.getByRole("alertdialog")
  await expect(dialog).toBeVisible()
  await expect(
    dialog.getByRole("heading", { name: "Delete 2 roles?" })
  ).toBeVisible()

  await dialog.getByRole("button", { name: "Delete roles" }).click()

  await expect(
    page.getByText("Roles deleted: 2", { exact: true })
  ).toBeVisible()
  await expect(bulkBar(page)).toHaveCount(0)
  // The total dropping is the logical proof the records are gone. Wait for
  // the refetched state before asserting absence so a skeleton cannot pass it.
  await expect(page.getByText("6 roles", { exact: true })).toBeVisible()
  await expectLogicalRowCount(page, 6)
  await expect(rowByText(page, "Developer")).toHaveCount(0)
  await expect(rowByText(page, "Tester")).toHaveCount(0)
})

test("bulk edit reports per-row failures while successful rows update", async ({
  page,
}) => {
  await loginAsAdmin(page)

  // A System Role cannot be set inactive; a demo Role can.
  await rowCheckbox(page, "Administrator").click()
  await scrollRowIntoView(page, rowByText(page, "Leader"))
  await rowCheckbox(page, "Leader").click()

  await bulkBar(page).getByRole("button", { name: "Edit", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("Status", { exact: true }).click()
  await page.getByRole("option", { name: "Inactive", exact: true }).click()
  await dialog.getByRole("button", { name: "Apply changes" }).click()

  await expect(
    page.getByText("Roles updated: 1 · failed: 1", { exact: true })
  ).toBeVisible()
  await expect(
    page.getByText("Administrator: system role", { exact: true })
  ).toBeVisible()
  await expect(bulkBar(page)).toHaveCount(0)

  // The body stays where the edit left it (near the late demo Role), so assert
  // that row first and then scroll back to the first row.
  const demoRow = await scrollRowIntoView(page, rowByText(page, "Leader"))
  await expect(demoRow.getByText("Inactive", { exact: true })).toBeVisible()
  const adminRow = await scrollRowIntoView(
    page,
    rowByText(page, "Administrator")
  )
  await expect(adminRow.getByText("Active", { exact: true })).toBeVisible()
})

test("bulk delete reports per-row failures while successful rows are removed", async ({
  page,
}) => {
  await loginAsAdmin(page)

  await rowCheckbox(page, "Administrator").click()
  await scrollRowIntoView(page, rowByText(page, "Leader"))
  await rowCheckbox(page, "Leader").click()
  await bulkBar(page)
    .getByRole("button", { name: "Delete", exact: true })
    .click()
  const dialog = page.getByRole("alertdialog")
  await dialog.getByRole("button", { name: "Delete roles" }).click()

  await expect(
    page.getByText("Roles deleted: 1 · failed: 1", { exact: true })
  ).toBeVisible()
  await expect(
    page.getByText("Administrator: system role", { exact: true })
  ).toBeVisible()
  // The total dropping by the one deleted record is the logical-count proof
  // that the row is genuinely gone.
  await expect(page.getByText("7 roles", { exact: true })).toBeVisible()
  await expectLogicalRowCount(page, 7)
  // The delete leaves the body where the action ran; scroll back to the top
  // before asserting the surviving first row.
  await scrollRowIntoView(page, rowByText(page, "Administrator"))
  await expect(rowByText(page, "Administrator")).toHaveCount(1)
  await expect(rowByText(page, "Leader")).toHaveCount(0)
})

test("selection clears whenever filters, sort, or page size change", async ({
  page,
}) => {
  await loginAsAdmin(page)

  // A filter change clears the selection.
  await scrollRowIntoView(page, rowByText(page, "Designer"))
  await rowCheckbox(page, "Designer").click()
  await expect(bulkBar(page)).toBeVisible()
  await page
    .getByRole("textbox", { name: "Title", exact: true })
    .fill("designer")
  await expect(bulkBar(page)).toHaveCount(0)
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0)

  await page.getByRole("button", { name: "Clear all" }).click()
  await expect(page.getByRole("table")).toBeVisible()

  // A sort change clears the selection.
  await scrollRowIntoView(page, rowByText(page, "Designer"))
  await rowCheckbox(page, "Designer").click()
  await expect(bulkBar(page)).toBeVisible()
  await page.getByRole("button", { name: "Title", exact: true }).click()
  await expect(bulkBar(page)).toHaveCount(0)
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0)

  // A page-size change clears the selection.
  await rowCheckbox(page, "Administrator").click()
  await expect(bulkBar(page)).toBeVisible()
  await page.getByLabel("Rows per page").click()
  await page.getByRole("option", { name: "10", exact: true }).click()
  await expect(bulkBar(page)).toHaveCount(0)
  await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(0)
})

test("members see no selection checkboxes or bulk controls", async ({
  page,
}) => {
  await login(page, "member@example.com", "memberpass")
  await openRoles(page)

  await expect(page.getByRole("table")).toBeVisible()
  await expect(page.getByRole("checkbox")).toHaveCount(0)
  await expect(bulkBar(page)).toHaveCount(0)
  await expect(
    page.getByRole("button", { name: "Edit", exact: true })
  ).toHaveCount(0)
  await expect(
    page.getByRole("button", { name: "Delete", exact: true })
  ).toHaveCount(0)
})

test("bulk actions emit counts-only role.bulk_action events", async ({
  page,
}) => {
  const messages: ConsoleMessage[] = []
  page.on("console", (message) => messages.push(message))

  await loginAsAdmin(page)

  await scrollRowIntoView(page, rowByText(page, "Designer"))
  await rowCheckbox(page, "Designer").click()
  await scrollRowIntoView(page, rowByText(page, "Tester"))
  await rowCheckbox(page, "Tester").click()
  await bulkBar(page).getByRole("button", { name: "Edit", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("Status", { exact: true }).click()
  await page.getByRole("option", { name: "Active", exact: true }).click()
  await dialog.getByRole("button", { name: "Apply changes" }).click()
  await expect(
    page.getByText("Roles updated: 2", { exact: true })
  ).toBeVisible()

  await expect
    .poll(async () => (await findEvent(messages, "role.bulk_action"))?.data)
    .toEqual({
      action: "update",
      selected: 2,
      updated: 2,
      failed: 0,
    })
  const updateEntry = await findEvent(messages, "role.bulk_action")
  expect(JSON.stringify(updateEntry)).not.toContain("Designer")

  await scrollRowIntoView(page, rowByText(page, "Designer"))
  await rowCheckbox(page, "Designer").click()
  await scrollRowIntoView(page, rowByText(page, "Tester"))
  await rowCheckbox(page, "Tester").click()
  await bulkBar(page)
    .getByRole("button", { name: "Delete", exact: true })
    .click()
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete roles" })
    .click()
  await expect(
    page.getByText("Roles deleted: 2", { exact: true })
  ).toBeVisible()

  await expect
    .poll(async () => {
      const entries = []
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
          (value as ConsoleEntry).event === "role.bulk_action"
        ) {
          entries.push((value as ConsoleEntry).data)
        }
      }
      return entries.find((entry) => entry?.action === "delete")
    })
    .toEqual({
      action: "delete",
      selected: 2,
      deleted: 2,
      failed: 0,
    })
})
