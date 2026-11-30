import { expect, test } from "@playwright/test"

import { login } from "./helpers"

/**
 * The confirmation must never disclose whether an address has an account, so
 * every well-formed submission — registered, unknown, or a removed account —
 * renders this exact sentence.
 */
const CONFIRMATION =
  "If an account exists for that email address, you'll receive a password reset link shortly."

test("the sign-in link opens the forgot page and every well-formed address gets the same confirmation", async ({
  page,
}) => {
  await page.goto("/login")
  await page.getByRole("link", { name: "Forgot password?" }).click()
  await expect(page).toHaveURL(/\/forgot-password$/)
  await expect(
    page.getByRole("heading", { name: "Forgot password?" })
  ).toBeVisible()

  // A registered demo account gets the generic confirmation.
  await page.getByLabel("Email").fill("member@example.com")
  await page.getByRole("button", { name: "Send reset link" }).click()
  const confirmation = page.getByText(CONFIRMATION)
  await expect(confirmation).toBeVisible()
  const registeredConfirmation = await confirmation.textContent()

  // An unknown address renders exactly the same confirmation. A removed
  // account is covered by the API smoke seam; the page cannot tell them apart.
  await page.goto("/forgot-password")
  await page.getByLabel("Email").fill("nobody@example.com")
  await page.getByRole("button", { name: "Send reset link" }).click()
  await expect(confirmation).toBeVisible()
  expect(await confirmation.textContent()).toBe(registeredConfirmation)
})

test("rejects a malformed email inline before sending any request", async ({
  page,
}) => {
  await page.goto("/forgot-password")
  await expect(
    page.getByRole("heading", { name: "Forgot password?" })
  ).toBeVisible()

  let resetRequests = 0
  page.on("request", (request) => {
    if (request.url().includes("/api/auth/forgot-password")) {
      resetRequests += 1
    }
  })

  await page.getByLabel("Email").fill("not-an-email")
  await page.getByRole("button", { name: "Send reset link" }).click()

  await expect(page.getByText("Enter a valid email address.")).toBeVisible()
  await expect(page.getByText(CONFIRMATION)).toHaveCount(0)
  expect(resetRequests).toBe(0)
})

test("redirects a signed-in visitor from the forgot page to the dashboard", async ({
  page,
}) => {
  await login(page, "member@example.com", "memberpass")

  await page.goto("/forgot-password")

  await expect(page).toHaveURL(/\/dashboard$/)
})
