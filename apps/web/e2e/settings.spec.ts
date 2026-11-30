import { expect, test } from "@playwright/test"

import { login } from "./helpers"

test("theme toggle switches dark and persists across reload", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")
  await page.goto("/settings")

  await page.getByRole("button", { name: "Dark" }).click()
  await expect(page.locator("html")).toHaveClass(/dark/)

  await page.reload()
  await expect(page.locator("html")).toHaveClass(/dark/)
})

test("locale switch translates the interface and persists", async ({ page }) => {
  await login(page, "admin@example.com", "adminpass")
  await page.goto("/settings")

  // English by default.
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()

  await page.getByRole("button", { name: "Tiếng Việt" }).click()
  await expect(page.getByRole("heading", { name: "Cài đặt" })).toBeVisible()

  await page.reload()
  await expect(page.getByRole("heading", { name: "Cài đặt" })).toBeVisible()
})

test("currency formats as USD for English and zero-decimal VND for Vietnamese", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")
  await page.goto("/settings")

  await expect(page.getByText(/\$1,234,567\.89/)).toBeVisible()

  await page.getByRole("button", { name: "Tiếng Việt" }).click()
  await expect(page.getByText(/1\.234\.568\s*₫/)).toBeVisible()
})

test("no longer offers password change", async ({ page }) => {
  await login(page, "admin@example.com", "adminpass")
  await page.goto("/settings")

  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible()

  // Password change lives on the Profile page now; Settings keeps only its
  // theme, locale, and currency preferences.
  await expect(
    page.getByRole("heading", { name: "Change password" })
  ).toHaveCount(0)
  await expect(page.getByLabel("Current password")).toHaveCount(0)
  await expect(page.getByLabel("New password")).toHaveCount(0)
  await expect(
    page.getByRole("button", { name: "Update password" })
  ).toHaveCount(0)
})
