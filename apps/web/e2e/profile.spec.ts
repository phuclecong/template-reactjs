import { expect, test, type Page } from "@playwright/test"

import { login } from "./helpers"

async function openProfile(page: Page) {
  await page.locator('[data-sidebar="footer"]').getByRole("button").click()
  await page.getByRole("menuitem", { name: "Edit profile" }).click()
  await expect(page).toHaveURL(/\/profile$/)
}

test("opens the profile from the sidebar footer and shows the authenticated identity", async ({
  page,
}) => {
  await login(page, "member@example.com", "memberpass")
  await openProfile(page)

  const breadcrumb = page.getByRole("navigation", { name: "breadcrumb" })
  await expect(breadcrumb.getByText("Profile")).toBeVisible()

  const main = page.getByRole("main")
  await expect(
    main.getByRole("heading", { name: "Edit profile" })
  ).toBeVisible()
  await expect(
    main.getByRole("heading", { name: "Profile", exact: true })
  ).toBeVisible()

  // The prefilled identity comes from GET /users/me, not just the session.
  await expect(main.getByLabel("Name")).toHaveValue("Alice Member")
  await expect(main.getByText("member@example.com")).toBeVisible()
  await expect(main.getByText("Member", { exact: true })).toBeVisible()

  // Email and Role are static rows; Name is the only identity input.
  await expect(main.getByRole("textbox", { name: "Name" })).toHaveCount(1)
  await expect(main.getByRole("textbox", { name: "Email" })).toHaveCount(0)
  await expect(main.getByRole("textbox", { name: "Role" })).toHaveCount(0)

  // Nothing to save until the name changes.
  await expect(
    main.getByRole("button", { name: "Save changes" })
  ).toBeDisabled()
})

test("shows every held Role under a plural label for a multi-Role user", async ({
  page,
}) => {
  await login(page, "bob@example.com", "bobpass")
  await openProfile(page)

  const main = page.getByRole("main")
  await expect(main.getByText("Roles", { exact: true })).toBeVisible()
  await expect(main.getByText("Manager, Member", { exact: true })).toBeVisible()
})

test("edits the name, updates the sidebar footer without reload, and persists", async ({
  page,
}) => {
  await login(page, "member@example.com", "memberpass")
  await openProfile(page)

  const main = page.getByRole("main")
  const footer = page.locator('[data-sidebar="footer"]')
  const nameInput = main.getByLabel("Name")
  const save = main.getByRole("button", { name: "Save changes" })

  await expect(nameInput).toHaveValue("Alice Member")
  await expect(save).toBeDisabled()

  // Same name with surrounding whitespace trims to the baseline: still a no-op.
  await nameInput.fill("  Alice Member  ")
  await expect(save).toBeDisabled()

  // A real change enables Save.
  await nameInput.fill("Mia Renamed")
  await expect(save).toBeEnabled()

  // Empty is rejected with the localized required message.
  await nameInput.fill("")
  await expect(save).toBeEnabled()
  await save.click()
  await expect(main.getByText("This field is required.")).toBeVisible()

  // Whitespace-only is rejected after trimming.
  await nameInput.fill("   ")
  await save.click()
  await expect(main.getByText("This field is required.")).toBeVisible()

  // A valid save succeeds and returns the form to pristine.
  await nameInput.fill("  Mia Renamed  ")
  await save.click()
  await expect(page.getByText("Profile updated")).toBeVisible()

  // The sidebar footer reflects the trimmed name without a reload.
  await expect(footer.getByText("Mia Renamed")).toBeVisible()
  await expect(save).toBeDisabled()

  // The change survives a reload and the session is still valid.
  await page.reload()
  await expect(page).toHaveURL(/\/profile$/)
  await expect(main.getByLabel("Name")).toHaveValue("Mia Renamed")
  await expect(footer.getByText("Mia Renamed")).toBeVisible()

  // Still signed in: the footer menu still offers Sign out.
  await footer.getByRole("button").click()
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible()
})
