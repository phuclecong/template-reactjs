import { expect, test, type Page } from "@playwright/test"

import { login, waitForDocumentLoad } from "./helpers"

const DEMO_GOOGLE_BUTTON = "Continue with Google (demo)"
const RESET_CONFIRMATION =
  "If an account exists for that email address, you'll receive a password reset link shortly."
const MOCK_RESET_LINK = "Open the reset link (demo)"
const RESET_SUCCESS_NOTICE =
  "Your password has been reset. Sign in with your new password."

async function signInWithGoogleDemo(page: Page) {
  await page.goto("/login")
  const dashboardLoaded = waitForDocumentLoad(page, /^\/dashboard$/)
  await page.getByRole("button", { name: DEMO_GOOGLE_BUTTON }).click()
  await dashboardLoaded
  await expect(page).toHaveURL(/\/dashboard$/)
}

async function signOut(page: Page) {
  await page.locator('[data-sidebar="footer"]').getByRole("button").click()
  const loggedOut = waitForDocumentLoad(page, /^\/login$/)
  await page.getByRole("menuitem", { name: "Sign out" }).click()
  await loggedOut
  await expect(page).toHaveURL(/\/login$/)
}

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

test("a Google-only User's Profile hides the change-password form and explains Google sign-in", async ({
  page,
}) => {
  // The demo identity is provisioned on first sign-in with no password.
  await signInWithGoogleDemo(page)
  await page.goto("/profile")

  const main = page.getByRole("main")
  await expect(
    main.getByRole("heading", { name: "You sign in with Google" })
  ).toBeVisible()
  await expect(main.getByText(/no password/i)).toBeVisible()

  // No form that could only fail: the section is gated on `hasPassword`.
  await expect(
    main.getByRole("heading", { name: "Change password" })
  ).toHaveCount(0)
  await expect(main.getByLabel("Current password")).toHaveCount(0)
})

test("a Google-only User sets a first password through Forgot password, then both sign-in methods work", async ({
  page,
}) => {
  // Signing in with the demo identity provisions google@example.com with no
  // password, so Password reset is the only path to a first one.
  await signInWithGoogleDemo(page)
  await signOut(page)

  // Forgot password reveals nothing; in mock mode it offers the demo link.
  await page.goto("/forgot-password")
  await page.getByLabel("Email").fill("google@example.com")
  await page.getByRole("button", { name: "Send reset link" }).click()
  await expect(page.getByText(RESET_CONFIRMATION)).toBeVisible()
  await page.getByRole("link", { name: MOCK_RESET_LINK }).click()
  await expect(page).toHaveURL(/\/reset-password\?token=/)

  // Setting the first password lands on sign-in with the one-shot notice.
  await page.getByLabel("New password").fill("google-pass")
  await page.getByRole("button", { name: "Reset password" }).click()
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByText(RESET_SUCCESS_NOTICE)).toBeVisible()

  // The new password signs in.
  await page.getByLabel("Email").fill("google@example.com")
  await page.getByLabel("Password").fill("google-pass")
  const signedIn = waitForDocumentLoad(page, /^\/dashboard$/)
  await page.getByRole("button", { name: "Sign in" }).click()
  await signedIn
  await expect(page).toHaveURL(/\/dashboard$/)

  // The Profile now offers password change instead of the Google explanation.
  await page.goto("/profile")
  const main = page.getByRole("main")
  await expect(
    main.getByRole("heading", { name: "Change password" })
  ).toBeVisible()
  await expect(
    main.getByRole("heading", { name: "You sign in with Google" })
  ).toHaveCount(0)

  // Google still signs in as the same identity: the subject was preserved.
  await signOut(page)
  await signInWithGoogleDemo(page)
  await expect(page.getByText("Grace Google").first()).toBeVisible()
})
