import { expect, test } from "@playwright/test"

import { login } from "./helpers"

test("/ redirects to /dashboard once signed in", async ({ page }) => {
  await login(page, "admin@example.com", "adminpass")

  await page.goto("/")
  await expect(page).toHaveURL(/\/dashboard$/)
})

test("/ redirects an unauthenticated visitor to /login", async ({ page }) => {
  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
})

test("/dashboard is the home with the shell, heading, and Task summary", async ({
  page,
}) => {
  await login(page, "admin@example.com", "adminpass")
  await expect(page).toHaveURL(/\/dashboard$/)

  const breadcrumb = page.getByRole("navigation", { name: "breadcrumb" })
  await expect(breadcrumb).toContainText("Dashboard")
  await expect(
    breadcrumb.getByRole("link", { name: "Dashboard" })
  ).toHaveAttribute("aria-current", "page")

  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible()
  await expect(page.getByTestId("dashboard-kpi-total")).toBeVisible()
  // The hidden chart tables are text alternatives, not a data table.
  await expect(
    page.getByRole("table", { name: "Tasks by status" })
  ).toBeAttached()
})
