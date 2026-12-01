import { expect, test, type Page } from "@playwright/test"

import { expectLogicalRowCount, login, rowByText } from "./helpers"

async function openUsers(page: Page) {
  await page.getByRole("link", { name: "Users" }).click()
  await expect(page).toHaveURL(/\/users$/)
  // Wait for the Users page itself before asserting on the table, otherwise
  // the Tasks table still mounted during the route transition can match.
  await expect(
    page.getByRole("textbox", { name: "Search users" })
  ).toBeVisible()
  await expect(page.getByRole("table")).toBeVisible()
}

test("admin assigns a Role by identity and deletes a user", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")

  // The sidebar footer shows the Role title, not a raw enum.
  await expect(
    page.locator('[data-sidebar="footer"]').getByText("Administrator")
  ).toBeVisible()

  await openUsers(page)

  // Both seeded users render with their Role titles.
  await expect(page.getByRole("cell", { name: "John Doe Admin" })).toBeVisible()
  await expect(page.getByRole("cell", { name: "Alice Member" })).toBeVisible()
  await expect(page.getByLabel("Role for John Doe Admin")).toContainText(
    "Administrator"
  )
  await expect(page.getByLabel("Role for Alice Member")).toContainText("Member")

  // Inactive Roles are offered by identity but unavailable for assignment.
  await page.getByLabel("Role for Alice Member").click()
  await expect(page.getByRole("option", { name: "Writer" })).toHaveAttribute(
    "aria-disabled",
    "true"
  )

  // Promote Alice Member to Administrator; the trigger reflects the new title.
  await page.getByRole("option", { name: "Administrator", exact: true }).click()
  await expect(page.getByText("Role updated")).toBeVisible()
  await expect(page.getByLabel("Role for Alice Member")).toContainText(
    "Administrator"
  )

  // Delete Alice Member.
  const aliceRow = rowByText(page, "Alice Member")
  await aliceRow.getByRole("button", { name: "Delete" }).click()
  const dialog = page.getByRole("alertdialog")
  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "Delete" }).click()

  await expect(page.getByText("User deleted")).toBeVisible()
  await expect(page.getByRole("cell", { name: "Alice Member" })).toHaveCount(0)
  // The page was smaller than the page size, so the row model itself shrinks;
  // a missing mounted row alone is not proof once rows can virtualize away.
  await expectLogicalRowCount(page, 1)
})

test("filters users by Role identity and clears the filter", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")
  await openUsers(page)

  const roleInput = page.getByRole("combobox", {
    name: "Role",
    exact: true,
  })
  await expect(roleInput).toHaveAttribute("placeholder", "Role")

  await roleInput.click()
  await roleInput.fill("mem")
  await expect(page.getByRole("option", { name: "Member" })).toBeVisible()
  await expect(page.getByRole("option", { name: "Administrator" })).toHaveCount(
    0
  )
  await page.getByRole("option", { name: "Member" }).click()

  await expect(page).toHaveURL(/roleId=rol_member/)
  await expect(page.getByRole("cell", { name: "Alice Member" })).toBeVisible()
  await expect(page.getByRole("cell", { name: "John Doe Admin" })).toHaveCount(
    0
  )

  // The single-select combobox does not render a clear control; filters clear
  // through the filter bar's Clear action.
  await page.getByRole("button", { name: "Clear", exact: true }).click()

  await expect(page).not.toHaveURL(/roleId=/)
  await expect(page.getByRole("cell", { name: "John Doe Admin" })).toBeVisible()
  await expect(page.getByRole("cell", { name: "Alice Member" })).toBeVisible()
})

test("filters users by an inactive Role identity", async ({ page }) => {
  await login(page, "admin@example.com", "adminpass")
  await openUsers(page)

  const roleInput = page.getByRole("combobox", {
    name: "Role",
    exact: true,
  })
  await roleInput.click()
  await roleInput.fill("Writer")
  await page.getByRole("option", { name: "Writer" }).click()

  await expect(page).toHaveURL(/roleId=rol_writer/)
  await expect(
    page.getByText("No users match your search or filters.")
  ).toBeVisible()
})

test("member sees the users list read-only with Role titles", async ({
  page,
}) => {
  await login(page, "member@example.com", "memberpass")
  await openUsers(page)

  // The list renders for a member, including the Role titles…
  await expect(page.getByRole("cell", { name: "John Doe Admin" })).toBeVisible()
  await expect(page.getByRole("cell", { name: "Alice Member" })).toBeVisible()
  await expect(
    page.getByRole("cell", { name: "Administrator", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("cell", { name: "Member", exact: true })
  ).toBeVisible()

  // …but role changes and deletes are hidden.
  await expect(page.getByLabel("Role for Alice Member")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Delete" })).toHaveCount(0)
})
