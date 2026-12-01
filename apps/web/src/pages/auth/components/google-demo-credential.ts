/**
 * The fixed demo Google identity (ADR-0025). Mock builds sign in as this one
 * account so evaluating the template needs no Google Cloud project; the
 * identity is provisioned on the first click and matched by its subject after
 * that, so no seed row is required.
 *
 * This module is imported dynamically and only from the demo branch of
 * `GoogleSignInButton`. It deliberately imports nothing: pulling
 * `@workspace/api/service` here would drag `@msw/data` into the login bundle.
 * It builds the same `mock.google.<base64url JSON>` shape the mock service
 * decodes, with `exp` in seconds since the epoch.
 */
const DEMO_GOOGLE_IDENTITY = {
  sub: "google-demo-grace",
  email: "google@example.com",
  name: "Grace Google",
  email_verified: true,
} as const

function base64UrlEncode(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

/** Builds a currently valid demo ID token for the fixed Google identity. */
export function buildDemoGoogleIdToken(): string {
  const claims = {
    ...DEMO_GOOGLE_IDENTITY,
    exp: Math.floor(Date.now() / 1000) + 60 * 60,
  }
  return `mock.google.${base64UrlEncode(JSON.stringify(claims))}`
}
