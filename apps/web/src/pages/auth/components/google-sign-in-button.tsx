import { useLogin } from "@refinedev/core"
import { useTranslation } from "react-i18next"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTheme } from "next-themes"
import { Button } from "@workspace/ui/components/button"
import i18n from "@/utils/i18n"
import { resolvePostLoginPath } from "@/utils/post-login"

/**
 * The Google sign-in control shared by the sign-in and register pages.
 *
 * Three modes, resolved at compile time (ADR-0024, ADR-0025):
 *
 * - `VITE_GOOGLE_CLIENT_ID` set: the real Google Identity Services adapter is
 *   loaded on demand, initializes with the client ID, and renders Google's own
 *   button. Its credential callback hands the ID token to the same
 *   `useLogin({ idToken })` path as the demo button.
 * - Client ID unset and `VITE_API_URL` unset: the in-browser mock is in use, so
 *   the button signs in as the fixed demo identity.
 * - Client ID unset and `VITE_API_URL` set: a real backend cannot accept the
 *   mock credential, so the control is hidden (with a development-time warning)
 *   instead of rendering a button that cannot work.
 *
 * The `import.meta.env` reads and the dynamic imports live together in this
 * module so Vite can fold the branches and keep the GIS adapter and the demo
 * credential out of the static sign-in/register chunks.
 */
export function GoogleSignInButton() {
  const { t } = useTranslation()
  // Read the compile-time client ID once so the mount effect below does not
  // re-run when the language (and therefore `t`) changes.
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID
  // GIS renders its own button, so it cannot inherit our CSS theme variables;
  // hand it the resolved scheme and re-render when the user switches themes.
  const { resolvedTheme } = useTheme()
  const buttonTheme = resolvedTheme === "dark" ? "dark" : "light"
  // Refine's built-in hook (repo convention); the login provider routes an
  // `idToken` to the Google transport and persists the session identically.
  const { mutate: login } = useLogin<{ idToken: string }>()
  const [error, setError] = useState<string | null>(null)
  const realButtonRef = useRef<HTMLDivElement | null>(null)

  const completeSignIn = useCallback(
    (idToken: string) => {
      setError(null)
      login(
        { idToken },
        {
          onSuccess: (result) => {
            if (!result.success) {
              setError(
                result.error instanceof Error
                  ? result.error.message
                  : t("google.failed")
              )
              return
            }
            void resolvePostLoginPath(result.redirectTo).then((path) =>
              window.location.assign(path)
            )
          },
          onError: (err) => {
            setError(err instanceof Error ? err.message : t("google.failed"))
          },
        }
      )
    },
    [login, t]
  )

  // GIS's credential callback outlives this render, so it must always call the
  // latest `completeSignIn` without making the setup effect depend on it.
  const completeSignInRef = useRef(completeSignIn)
  useEffect(() => {
    completeSignInRef.current = completeSignIn
  }, [completeSignIn])

  useEffect(() => {
    // Keep this compile-time gate before the dynamic import so a build without
    // a client ID never bundles or loads the GIS adapter.
    if (!clientId) return
    const container = realButtonRef.current
    if (!container) return

    let cancelled = false
    void (async () => {
      try {
        const { renderGoogleSignIn } = await import("./google-identity")
        if (cancelled) return
        await renderGoogleSignIn({
          clientId,
          container,
          theme: buttonTheme,
          onCredential: (idToken) => {
            if (!cancelled) completeSignInRef.current(idToken)
          },
        })
      } catch {
        // A blocked/failed script (or unavailable `window.google`) must not
        // take down the page: report it inline and leave password sign-in
        // untouched. Use the i18n singleton so `t` is not an effect dependency.
        if (!cancelled) setError(i18n.t("google.loadFailed"))
      }
    })()

    return () => {
      cancelled = true
      container.replaceChildren()
    }
    // The cleanup clears the rendered button, so a theme change safely swaps
    // the light button for the dark one instead of stacking two.
  }, [clientId, buttonTheme])

  if (import.meta.env.VITE_GOOGLE_CLIENT_ID) {
    return (
      <div className="flex flex-col gap-4">
        <div
          ref={realButtonRef}
          role="group"
          aria-label={t("google.continue")}
          className="flex justify-center"
          // next-themes writes `color-scheme: dark` onto <html>, and
          // Chrome/Firefox propagate that into the cross-origin GIS iframe,
          // which makes Google paint an opaque white backdrop around its
          // button. Pin the iframe's scheme to light and let the `theme`
          // option (see google-identity.ts) alone choose the button colours.
          style={{ colorScheme: "light" }}
        />
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <div
          aria-hidden="true"
          className="flex items-center gap-2 text-xs text-muted-foreground"
        >
          <span className="h-px flex-1 bg-border" />
          <span>{t("google.or")}</span>
          <span className="h-px flex-1 bg-border" />
        </div>
      </div>
    )
  }

  if (import.meta.env.VITE_API_URL) {
    if (import.meta.env.DEV) {
      console.warn(
        "Google sign-in is hidden: VITE_GOOGLE_CLIENT_ID is unset and the app targets a real backend."
      )
    }
    return null
  }

  function handleDemoSignIn() {
    void (async () => {
      // Keep this compile-time gate before the dynamic import so a real-backend
      // build never bundles the demo credential module.
      if (import.meta.env.VITE_API_URL) return
      const { buildDemoGoogleIdToken } =
        await import("./google-demo-credential")
      completeSignIn(buildDemoGoogleIdToken())
    })()
  }

  return (
    <div className="flex flex-col gap-4">
      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={handleDemoSignIn}
      >
        {t("google.continueDemo")}
      </Button>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
      <div
        aria-hidden="true"
        className="flex items-center gap-2 text-xs text-muted-foreground"
      >
        <span className="h-px flex-1 bg-border" />
        <span>{t("google.or")}</span>
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  )
}
