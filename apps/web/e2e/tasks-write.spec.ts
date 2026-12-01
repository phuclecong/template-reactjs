import { expect, test, type Page } from "@playwright/test"

import { rowByText } from "./helpers"

async function login(page: Page, email: string, password: string) {
  await page.goto("/login")
  await page.getByLabel("Email").fill(email)
  await page.getByLabel("Password").fill(password)
  await page.getByRole("button", { name: "Sign in" }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
}

async function openTasks(page: Page) {
  await page
    .locator('[data-sidebar="menu-button"]', { hasText: "Tasks" })
    .click()
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(page.getByRole("table")).toBeVisible()
}

test("admin creates, edits, and deletes a task", async ({ page }) => {
  await login(page, "admin@example.com", "adminpass")
  await openTasks(page)

  // Create a task with every field populated.
  await page.getByRole("button", { name: "New task" }).click()
  const createDialog = page.getByRole("dialog")
  await expect(createDialog).toBeVisible()
  await createDialog.getByLabel("Title").fill("E2E write task")
  await createDialog
    .getByLabel("Description")
    .fill("created by the write-path spec")
  await createDialog.getByLabel("Status").click()
  await page.getByRole("option", { name: "Done" }).click()
  await createDialog.getByLabel("Priority").click()
  await page.getByRole("option", { name: "High" }).click()
  await createDialog.getByLabel("Assignee").click()
  await page.getByRole("option", { name: "Alice Member" }).click()
  await createDialog.getByLabel("Due date").click()
  await page.getByRole("button", { name: /^Today,/ }).click()
  // The popover stays open after a date pick so a time can be set.
  await page.getByLabel("Time", { exact: true }).fill("14:30")
  await page.getByRole("button", { name: "Done" }).click()
  await expect(createDialog.getByLabel("Due date")).toContainText("2:30 PM")
  await createDialog.getByRole("button", { name: "Create task" }).click()

  await expect(page.getByText("Task created")).toBeVisible()

  // Isolate the new row and confirm the fields persisted. The Due date is
  // rendered in the user's locale and timezone, not as a raw ISO instant.
  await page.getByLabel("Search tasks").fill("E2E write task")
  const createdRow = rowByText(page, "E2E write task")
  await expect(createdRow).toBeVisible()
  await expect(createdRow.getByText("Done", { exact: true })).toBeVisible()
  await expect(createdRow.getByText("High", { exact: true })).toBeVisible()
  await expect(
    createdRow.getByText("created by the write-path spec")
  ).toBeVisible()
  await expect(createdRow.getByText(/2:30 PM/)).toBeVisible()

  // Edit the title and the Due time; both persist as one datetime.
  await createdRow.getByRole("button", { name: "Edit" }).click()
  const editDialog = page.getByRole("dialog")
  await expect(editDialog).toBeVisible()
  await editDialog.getByLabel("Title").fill("E2E write task renamed")
  await expect(editDialog.getByLabel("Due date")).not.toContainText(
    "Pick a date"
  )
  await editDialog.getByLabel("Due date").click()
  await page.getByLabel("Time", { exact: true }).fill("16:45")
  await page.getByRole("button", { name: "Done" }).click()
  await editDialog.getByRole("button", { name: "Save changes" }).click()

  await expect(page.getByText("Task updated")).toBeVisible()
  const renamedRow = rowByText(page, "E2E write task renamed")
  await expect(renamedRow).toBeVisible()
  await expect(renamedRow.getByText(/4:45 PM/)).toBeVisible()

  // Clearing the Due date through the picker persists null.
  await renamedRow.getByRole("button", { name: "Edit" }).click()
  const clearDialog = page.getByRole("dialog")
  await expect(clearDialog).toBeVisible()
  await clearDialog.getByLabel("Due date").click()
  await page.getByRole("button", { name: "Clear", exact: true }).click()
  await clearDialog.getByRole("button", { name: "Save changes" }).click()

  await expect(page.getByText("Task updated")).toBeVisible()
  await expect(renamedRow.getByText(/4:45 PM/)).toHaveCount(0)

  // Delete the task; it disappears.
  await renamedRow.getByRole("button", { name: "Delete" }).click()
  const deleteDialog = page.getByRole("alertdialog")
  await expect(deleteDialog).toBeVisible()
  await deleteDialog.getByRole("button", { name: "Delete" }).click()

  await expect(page.getByText("Task deleted")).toBeVisible()
  // The search still narrows the list to the deleted task, so the logical
  // result set is now empty and the shell shows the no-match state. That is
  // stronger than a missing mounted row, which virtualization can also cause.
  await expect(
    page.getByText("No tasks match your search or filters.")
  ).toBeVisible()
  await expect(page.getByRole("table")).toHaveCount(0)
  await expect(page.getByText("E2E write task renamed")).toHaveCount(0)
})

test("member can edit/delete only their own tasks", async ({ page }) => {
  await login(page, "member@example.com", "memberpass")
  await openTasks(page)

  // "Build the MSW mock" is seeded to the member; actions are enabled.
  await page.getByLabel("Search tasks").fill("Build the MSW mock")
  const ownRow = rowByText(page, "Build the MSW mock")
  await expect(ownRow).toBeVisible()
  await expect(ownRow.getByRole("button", { name: "Edit" })).toBeEnabled()
  await expect(ownRow.getByRole("button", { name: "Delete" })).toBeEnabled()

  // "Author the OpenAPI contract" belongs to the admin; actions are disabled.
  await page.getByLabel("Search tasks").fill("Author the OpenAPI contract")
  const adminRow = rowByText(page, "Author the OpenAPI contract")
  await expect(adminRow).toBeVisible()
  await expect(adminRow.getByRole("button", { name: "Edit" })).toBeDisabled()
  await expect(adminRow.getByRole("button", { name: "Delete" })).toBeDisabled()
})
