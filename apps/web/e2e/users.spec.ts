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

async function openRolesPopover(page: Page, name: string) {
  await page.getByRole("button", { name: `Roles for ${name}` }).click()
  await expect(page.getByRole("dialog")).toBeVisible()
}

/** A mock bearer token for the seeded Administrator. */
function adminAccessToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: "usr_admin",
      roleIds: ["rol_admin"],
      type: "access",
      passwordVersion: 0,
    }),
    "utf8"
  ).toString("base64url")
  return `mock.${payload}`
}

/**
 * Directly replaces a Page's access settings as an Administrator. Page
 * definitions are not persisted in the mock (ADR-0028), so this runs while the
 * User under test is signed in; the shared snapshot is then refreshed through
 * TanStack Query's visibility hook rather than a document reload.
 */
async function setPageAccessAsAdmin(
  page: Page,
  pageId: string,
  body: unknown
) {
  await page.evaluate(
    async ({ id, settings, token }) => {
      const headers = {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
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
    { id: pageId, settings: body, token: adminAccessToken() }
  )

  await page.evaluate(() =>
    window.dispatchEvent(new Event("visibilitychange"))
  )
}

test("admin manages Role sets and deletes a user", async ({ page }) => {
  await login(page, "admin@example.com", "adminpass")

  // The sidebar footer shows the Role title, not a raw enum.
  await expect(
    page.locator('[data-sidebar="footer"]').getByText("Administrator")
  ).toBeVisible()

  await openUsers(page)

  // All seeded users render with one chip per held Role.
  await expect(
    page.getByRole("cell", { name: "John Doe Admin", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("cell", { name: "Alice Member", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("cell", { name: "Bob Multi", exact: true })
  ).toBeVisible()
  await expect(page.getByLabel("Roles for John Doe Admin")).toContainText(
    "Administrator"
  )
  await expect(page.getByLabel("Roles for Alice Member")).toContainText(
    "Member"
  )
  // Bob Multi holds several Roles.
  await expect(page.getByLabel("Roles for Bob Multi")).toContainText("Member")
  await expect(page.getByLabel("Roles for Bob Multi")).toContainText("Manager")

  // Add a Role: the held set and an active Role are checked, then saved once.
  await openRolesPopover(page, "Alice Member")
  await expect(page.getByRole("checkbox", { name: "Member" })).toBeChecked()
  // An inactive Role the User does not hold is not offered.
  await expect(page.getByRole("checkbox", { name: "Writer" })).toHaveCount(0)
  await page.getByRole("checkbox", { name: "Manager" }).click()
  await page.getByRole("button", { name: "Save" }).click()
  await expect(page.getByText("Roles updated")).toBeVisible()
  await expect(page.getByLabel("Roles for Alice Member")).toContainText(
    "Member"
  )
  await expect(page.getByLabel("Roles for Alice Member")).toContainText(
    "Manager"
  )

  // Remove a Role: unchecking Member leaves the remaining Role in place.
  await openRolesPopover(page, "Alice Member")
  await page.getByRole("checkbox", { name: "Member" }).click()
  await page.getByRole("button", { name: "Save" }).click()
  await expect(page.getByText("Roles updated")).toBeVisible()
  await expect(page.getByLabel("Roles for Alice Member")).toContainText(
    "Manager"
  )
  await expect(page.getByLabel("Roles for Alice Member")).not.toContainText(
    "Member"
  )

  // Delete Alice Member.
  const aliceRow = rowByText(page, "Alice Member")
  await aliceRow.getByRole("button", { name: "Delete" }).click()
  const dialog = page.getByRole("alertdialog")
  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "Delete" }).click()

  await expect(page.getByText("User deleted")).toBeVisible()
  await expect(
    page.getByRole("cell", { name: "Alice Member", exact: true })
  ).toHaveCount(0)
  // The page was smaller than the page size, so the row model itself shrinks;
  // a missing mounted row alone is not proof once rows can virtualize away.
  // Admin and Bob Multi remain after Alice is deleted.
  await expectLogicalRowCount(page, 2)
})

test("filters users by any held Role and clears the filter", async ({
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
  // Member is shared: both Alice (Member only) and Bob (Member + Manager)
  // match, while the Administrator is excluded.
  await expect(
    page.getByRole("cell", { name: "Alice Member", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("cell", { name: "Bob Multi", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("cell", { name: "John Doe Admin", exact: true })
  ).toHaveCount(0)

  // The single-select combobox does not render a clear control; filters clear
  // through the filter bar's Clear action.
  await page.getByRole("button", { name: "Clear", exact: true }).click()

  await expect(page).not.toHaveURL(/roleId=/)
  await expect(
    page.getByRole("cell", { name: "John Doe Admin", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("cell", { name: "Alice Member", exact: true })
  ).toBeVisible()

  // Bob is the only holder of Manager among his other Roles.
  await roleInput.click()
  await roleInput.fill("man")
  await page.getByRole("option", { name: "Manager" }).click()

  await expect(page).toHaveURL(/roleId=rol_manager/)
  await expect(
    page.getByRole("cell", { name: "Bob Multi", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("cell", { name: "Alice Member", exact: true })
  ).toHaveCount(0)
  await expect(
    page.getByRole("cell", { name: "John Doe Admin", exact: true })
  ).toHaveCount(0)

  await page.getByRole("button", { name: "Clear", exact: true }).click()
  await expect(page).not.toHaveURL(/roleId=/)
  await expect(
    page.getByRole("cell", { name: "Alice Member", exact: true })
  ).toBeVisible()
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

test("member sees the users list read-only with every held Role", async ({
  page,
}) => {
  await login(page, "member@example.com", "memberpass")
  await openUsers(page)

  // The list renders for a member, including one chip per held Role…
  await expect(
    page.getByRole("cell", { name: "John Doe Admin", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("cell", { name: "Alice Member", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("cell", { name: "Bob Multi", exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("cell", { name: "Administrator", exact: true })
  ).toBeVisible()
  // Bob shows both of his Roles.
  await expect(
    rowByText(page, "Bob Multi").getByText("Member", { exact: true })
  ).toBeVisible()
  await expect(
    rowByText(page, "Bob Multi").getByText("Manager", { exact: true })
  ).toBeVisible()

  // …but role changes and deletes are hidden.
  await expect(page.getByRole("button", { name: /^Roles for / })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Delete" })).toHaveCount(0)
})

test("a member with Users edit manages non-Administrators and cannot mint or delete Administrators", async ({
  page,
}) => {
  await login(page, "member@example.com", "memberpass")
  await expect(page.getByRole("link", { name: "Users" })).toBeVisible()
  await setPageAccessAsAdmin(page, "users", {
    accessMode: "private",
    admins: [{ type: "role", id: "rol_admin" }],
    permissions: [{ type: "role", id: "rol_member", level: "edit" }],
  })

  await openUsers(page)

  // The Administrator Role is never offered to a non-Administrator editor.
  await openRolesPopover(page, "Bob Multi")
  await expect(
    page.getByRole("checkbox", { name: "Administrator" })
  ).toHaveCount(0)
  await page.getByRole("checkbox", { name: "Developer" }).click()
  await page.getByRole("button", { name: "Save" }).click()
  await expect(page.getByText("Roles updated")).toBeVisible()
  await expect(page.getByLabel("Roles for Bob Multi")).toContainText(
    "Developer"
  )

  // A User holding the Administrator Role shows read-only chips and no Delete.
  const adminRow = rowByText(page, "John Doe Admin")
  await expect(
    adminRow.getByRole("button", { name: /^Roles for / })
  ).toHaveCount(0)
  await expect(adminRow.getByRole("button", { name: "Delete" })).toHaveCount(0)

  // A non-Administrator can delete a User who does not hold the Administrator Role.
  const bobRow = rowByText(page, "Bob Multi")
  await bobRow.getByRole("button", { name: "Delete" }).click()
  const dialog = page.getByRole("alertdialog")
  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "Delete" }).click()
  await expect(page.getByText("User deleted")).toBeVisible()
})
