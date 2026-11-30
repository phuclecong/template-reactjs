import { expect, test } from "@playwright/test"

import { login, waitForDocumentLoad } from "./helpers"

/**
 * The confirmation must never disclose whether an address has an account, so
 * every well-formed submission — registered, unknown, or a removed account —
 * renders this exact sentence.
 */
const CONFIRMATION =
  "If an account exists for that email address, you'll receive a password reset link shortly."
const MOCK_LINK = "Open the reset link (demo)"
const SUCCESS_NOTICE =
  "Your password has been reset. Sign in with your new password."
const INVALID_LINK =
  "This reset link is invalid or has expired. Request a new link to continue."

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

test("completes the reset journey from the sign-in link and rejects the consumed link", async ({
  page,
}) => {
  // The sign-in page links to the forgot page.
  await page.goto("/login")
  await page.getByRole("link", { name: "Forgot password?" }).click()
  await expect(page).toHaveURL(/\/forgot-password$/)
  await expect(
    page.getByRole("heading", { name: "Forgot password?" })
  ).toBeVisible()

  // An unknown address gets the generic confirmation and — in a mock build —
  // the demo affordance, just like a registered account.
  await page.getByLabel("Email").fill("nobody@example.com")
  await page.getByRole("button", { name: "Send reset link" }).click()
  const confirmation = page.getByText(CONFIRMATION)
  await expect(confirmation).toBeVisible()
  const unknownConfirmation = await confirmation.textContent()
  await expect(page.getByRole("link", { name: MOCK_LINK })).toBeVisible()

  // The demo email gets exactly the same confirmation text.
  await page.goto("/forgot-password")
  await page.getByLabel("Email").fill("member@example.com")
  await page.getByRole("button", { name: "Send reset link" }).click()
  await expect(confirmation).toBeVisible()
  expect(await confirmation.textContent()).toBe(unknownConfirmation)

  // The mock affordance opens the reset page with the token in the query.
  const resetLink = page.getByRole("link", { name: MOCK_LINK })
  const href = await resetLink.getAttribute("href")
  expect(href).toMatch(/^\/reset-password\?token=/)
  const token = new URL(href ?? "", "http://localhost").searchParams.get(
    "token"
  )
  expect(token).toBeTruthy()

  await resetLink.click()
  await expect(page).toHaveURL(/\/reset-password\?token=/)
  await expect(
    page.getByRole("heading", { name: "Reset password" })
  ).toBeVisible()
  // The secret stays out of the rendered page.
  await expect(page.getByText(token ?? "")).toHaveCount(0)

  // A password under the API's minimum is a field error, not a misleading
  // "invalid link" failure: the form never sends it.
  await page.getByLabel("New password").fill("short")
  await page.getByRole("button", { name: "Reset password" }).click()
  await expect(
    page.getByText("Password must be at least 8 characters.")
  ).toBeVisible()
  await expect(page.getByText(INVALID_LINK)).toHaveCount(0)

  // A new password is accepted and sign-in shows the one-shot success notice.
  await page.getByLabel("New password").fill("journey-pass")
  await page.getByRole("button", { name: "Reset password" }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByText(SUCCESS_NOTICE)).toBeVisible()

  // The new password signs in.
  await page.getByLabel("Email").fill("member@example.com")
  await page.getByLabel("Password").fill("journey-pass")
  const signedIn = waitForDocumentLoad(page, /^\/dashboard$/)
  await page.getByRole("button", { name: "Sign in" }).click()
  await signedIn
  await expect(page).toHaveURL(/\/dashboard$/)

  // Sign out, then prove the old password no longer works.
  await page.locator('[data-sidebar="footer"]').getByRole("button").click()
  const loggedOut = waitForDocumentLoad(page, /^\/login$/)
  await page.getByRole("menuitem", { name: "Sign out" }).click()
  await loggedOut

  await page.getByLabel("Email").fill("member@example.com")
  await page.getByLabel("Password").fill("memberpass")
  await page.getByRole("button", { name: "Sign in" }).click()
  await expect(page.getByRole("alert")).toBeVisible()
  await expect(page).toHaveURL(/\/login$/)

  // Reopening a consumed link fails with the invalid-link error and a way back.
  await page.goto(href ?? "/forgot-password")
  await page.getByLabel("New password").fill("another-pass")
  await page.getByRole("button", { name: "Reset password" }).click()
  await expect(page.getByRole("alert")).toContainText(INVALID_LINK)
  const newLink = page.getByRole("link", { name: "Request a new reset link" })
  await expect(newLink).toBeVisible()
  await newLink.click()
  await expect(page).toHaveURL(/\/forgot-password$/)
})

test("a signed-in visitor can complete a reset and lands on sign-in, signed out", async ({
  page,
}) => {
  // Obtain a link while signed out, as the email would.
  await page.goto("/forgot-password")
  await page.getByLabel("Email").fill("member@example.com")
  await page.getByRole("button", { name: "Send reset link" }).click()
  const href = await page
    .getByRole("link", { name: MOCK_LINK })
    .getAttribute("href")
  expect(href).toBeTruthy()

  // Sign in with the old password, then open the public reset page.
  await login(page, "member@example.com", "memberpass")
  await page.goto(href ?? "/forgot-password")
  await expect(
    page.getByRole("heading", { name: "Reset password" })
  ).toBeVisible()

  await page.getByLabel("New password").fill("signed-in-pass")
  await page.getByRole("button", { name: "Reset password" }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByText(SUCCESS_NOTICE)).toBeVisible()

  // The reset cleared the session: a protected route bounces to sign-in.
  await page.goto("/dashboard")
  await expect(page).toHaveURL(/\/login$/)
})
