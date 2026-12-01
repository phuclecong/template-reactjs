/**
 * Google Identity Services (GIS) adapter for real Google sign-in (ADR-0025).
 *
 * This is intentionally a thin, untested wrapper around Google's `initialize`
 * and `renderButton`: exercising it needs Google's live service and a browser,
 * and the agreed coverage seam for Google sign-in is the demo path plus the
 * provider/transport tests, which run through the same `login({ idToken })`
 * code below this wrapper. Do not add a jsdom mock of `window.google`; that
 * would test this file's internals rather than user-facing behaviour.
 *
 * The module is imported dynamically from the compile-time
 * `VITE_GOOGLE_CLIENT_ID` branch of `GoogleSignInButton`, so neither it nor
 * Google's script is part of the sign-in/register chunks.
 */

/** The credential payload GIS hands to the `initialize` callback. */
interface GoogleCredentialResponse {
  /** The Google ID token to exchange at `POST /auth/google`. */
  credential?: string
}

interface GoogleButtonOptions {
  theme?: "outline" | "filled_blue" | "filled_black"
  size?: "large" | "medium" | "small"
  text?: "signin_with" | "signup_with" | "continue_with" | "signin"
  shape?: "rectangular" | "pill" | "circle" | "square"
  logo_alignment?: "left" | "center"
  width?: number
}

interface GoogleAccountsId {
  initialize(options: {
    client_id: string
    callback: (response: GoogleCredentialResponse) => void
  }): void
  renderButton(parent: HTMLElement, options: GoogleButtonOptions): void
}

// Minimal local declarations for the slice of `window.google` this adapter
// uses. The template does not depend on a Google `@types` package.
declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId
      }
    }
  }
}

const GIS_SCRIPT_SRC = "https://accounts.google.com/gsi/client"

let gisLoad: Promise<void> | null = null

// GIS's `initialize` wires an app-wide callback; it must be called once per
// client ID rather than on every mount, locale change, or StrictMode re-run.
// Re-renders of the button therefore only refresh this module-level callback,
// which the already-initialized GIS invocation continues to consult.
let initializedClientId: string | null = null
let latestCredentialCallback:
  | ((response: GoogleCredentialResponse) => void)
  | null = null

function isGoogleIdentityReady(): boolean {
  return Boolean(window.google?.accounts?.id)
}

/**
 * Loads the GIS client script once per page. Concurrent callers share a single
 * promise, so StrictMode's double effect or two auth pages cannot append two
 * scripts. A failed load clears the cached promise so a later mount can retry.
 */
function loadGoogleIdentityServices(): Promise<void> {
  if (isGoogleIdentityReady()) return Promise.resolve()
  if (gisLoad) return gisLoad

  gisLoad = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script")
    script.src = GIS_SCRIPT_SRC
    script.async = true
    script.defer = true

    const fail = (message: string) => {
      gisLoad = null
      script.remove()
      reject(new Error(message))
    }

    script.onload = () => {
      if (isGoogleIdentityReady()) resolve()
      else fail("Google Identity Services loaded without exposing accounts.id.")
    }
    script.onerror = () => fail("Failed to load Google Identity Services.")
    document.head.append(script)
  })

  return gisLoad
}

export interface GoogleSignInOptions {
  /** Public OAuth client ID; no client secret is involved. */
  clientId: string
  /** Element Google's own button is rendered into. */
  container: HTMLElement
  /**
   * The app's resolved colour scheme. GIS only ships light and dark variants,
   * so this picks the one that sits on the current page background:
   * `outline` (white) for light, `filled_black` (black) for dark.
   */
  theme?: "light" | "dark"
  /** Receives the raw Google ID token for the provider's `login({ idToken })`. */
  onCredential: (idToken: string) => void
}

/**
 * Loads GIS, initializes it with the client ID, and renders Google's button
 * into `container`. Rejects when the script cannot load or `window.google` is
 * unavailable, letting the caller surface a translated failure while the
 * password form stays usable.
 */
export async function renderGoogleSignIn({
  clientId,
  container,
  theme = "light",
  onCredential,
}: GoogleSignInOptions): Promise<void> {
  await loadGoogleIdentityServices()

  const accountsId = window.google?.accounts?.id
  if (!accountsId) {
    throw new Error("Google Identity Services is unavailable.")
  }

  latestCredentialCallback = (response) => {
    const credential = response.credential
    if (typeof credential === "string" && credential.length > 0) {
      onCredential(credential)
    }
  }

  if (initializedClientId !== clientId) {
    accountsId.initialize({
      client_id: clientId,
      callback: (response) => latestCredentialCallback?.(response),
    })
    initializedClientId = clientId
  }

  // Google caps the button width at 400 px. Use the form column when it has
  // been measured, otherwise a sensible default.
  const width = Math.min(
    400,
    Math.max(200, Math.round(container.clientWidth) || 320)
  )

  accountsId.renderButton(container, {
    theme: theme === "dark" ? "filled_black" : "outline",
    size: "large",
    text: "continue_with",
    shape: "rectangular",
    logo_alignment: "left",
    width,
  })
}
