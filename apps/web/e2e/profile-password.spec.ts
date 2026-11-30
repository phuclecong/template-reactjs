import { expect, test } from "@playwright/test"

import { login } from "./helpers"

test("changes the password from the Profile page and survives a wrong current password", async ({
  page,
}) => {
  await login(page, "member@example.com", "memberpass")
  await page.goto("/profile")

  const main = page.getByRole("main")
  await expect(
    main.getByRole("heading", { name: "Change password" })
  ).toBeVisible()

  // A successful change shows success feedback and clears the form.
  await main.getByLabel("Current password").fill("memberpass")
  await main.getByLabel("New password").fill("newpass123")
  await main.getByRole("button", { name: "Update password" }).click()
  await expect(page.getByText("Password updated")).toBeVisible()

  // The old password is now wrong: the change fails without ending the session.
  await main.getByLabel("Current password").fill("memberpass")
  await main.getByLabel("New password").fill("another123")
  await main.getByRole("button", { name: "Update password" }).click()
  await expect(page.getByText("Failed to update password")).toBeVisible()

  // Still on the Profile page and still signed in.
  await expect(page).toHaveURL(/\/profile$/)
  await expect(page.locator('[data-sidebar="footer"]')).toBeVisible()
  await expect(
    main.getByRole("heading", { name: "Change password" })
  ).toBeVisible()
})
