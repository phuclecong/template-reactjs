import { expect, test } from "@playwright/test"

import { login } from "./helpers"

test("opens the profile from the sidebar footer and shows the authenticated identity", async ({
  page,
}) => {
  await login(page, "member@example.com", "memberpass")

  await page.locator('[data-sidebar="footer"]').getByRole("button").click()
  await page.getByRole("menuitem", { name: "Edit profile" }).click()

  await expect(page).toHaveURL(/\/profile$/)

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
  await expect(main.getByText("Mia Member")).toBeVisible()
  await expect(main.getByText("member@example.com")).toBeVisible()
  await expect(main.getByText("Member", { exact: true })).toBeVisible()

  // Email, Role, and the pending name edit are static rows, not inputs.
  await expect(main.getByRole("textbox")).toHaveCount(0)
})
