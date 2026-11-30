import { Link } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { useForgotPassword } from "@refinedev/core"
import { useEffect, useMemo, useState } from "react"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { Button } from "@workspace/ui/components/button"
import { Field, FieldError, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"

/**
 * Mock-build-only affordance. A real deployment delivers the Reset token by
 * email, which this template does not have. When the in-browser mock is in use
 * (`VITE_API_URL` unset at compile time) the tab that submitted the address can
 * read the newest pending token from the persisted store and offer a link to
 * the reset page. The `VITE_API_URL` check and the dynamic import live together
 * so the real-backend build folds the branch away and never bundles the
 * collections. Because the store is persisted, the produced link also works
 * when opened in another tab.
 */
function MockResetLink({ email }: { email: string }) {
  const { t } = useTranslation()
  const [token, setToken] = useState<string | null>(null)

  useEffect(() => {
    if (import.meta.env.VITE_API_URL) return
    let cancelled = false
    void (async () => {
      const { resetTokens } = await import("@workspace/api/collections")
      const newest = resetTokens
        .all()
        .filter((record) => record.email === email && !record.usedAt)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
      if (!cancelled) setToken(newest?.token ?? null)
    })()
    return () => {
      cancelled = true
    }
  }, [email])

  if (import.meta.env.VITE_API_URL) return null
  if (!token) return null

  return (
    <p>
      <Link
        to={`/reset-password?token=${encodeURIComponent(token)}`}
        className="text-primary underline"
      >
        {t("forgotPassword.mockResetLink")}
      </Link>
    </p>
  )
}

/**
 * Requests a Reset token through Refine's `useForgotPassword`. The success
 * screen is deliberately generic: the auth provider turns the API's bare 202
 * into `success: true` for every well-formed address, so the page never learns
 * whether an account exists.
 */
export function ForgotPasswordForm() {
  const { t } = useTranslation()
  const [submitted, setSubmitted] = useState(false)
  const [submittedEmail, setSubmittedEmail] = useState("")
  const [error, setError] = useState<string | null>(null)

  const schema = useMemo(
    () =>
      z.object({
        email: z.email(t("validation.email")),
      }),
    [t]
  )

  type ForgotPasswordValues = z.infer<typeof schema>

  const { mutate: forgotPassword, isPending } =
    useForgotPassword<ForgotPasswordValues>({
      mutationOptions: {
        // Replacing the default handlers keeps Refine from opening a toast and
        // lets the page own the confirmation and the inline error.
        onSuccess: (result) => {
          // The hook's success payload is `AuthActionResponse | string | false
          // | void`; only an object can carry the provider's outcome.
          if (typeof result !== "object" || result === null) {
            setError(t("forgotPassword.failed"))
            return
          }
          if (!result.success) {
            setError(
              result.error instanceof Error
                ? result.error.message
                : t("forgotPassword.failed")
            )
            return
          }
          setSubmitted(true)
        },
        onError: (err) => {
          setError(
            err instanceof Error ? err.message : t("forgotPassword.failed")
          )
        },
      },
    })

  const form = useForm<ForgotPasswordValues>({
    resolver: zodResolver(schema),
    defaultValues: { email: "" },
  })

  function onSubmit(values: ForgotPasswordValues) {
    setError(null)
    // The API normalizes the address the same way; keep the two in step so the
    // mock affordance looks up the record that was actually recorded.
    setSubmittedEmail(values.email.trim().toLowerCase())
    forgotPassword(values)
  }

  if (submitted) {
    return (
      <main className="flex min-h-svh items-center justify-center p-6">
        <div className="flex w-full max-w-sm flex-col gap-4 text-sm">
          <h1 className="text-lg font-medium">
            {t("forgotPassword.confirmation.title")}
          </h1>
          <p role="status" className="text-muted-foreground">
            {t("forgotPassword.confirmation.body")}
          </p>
          <MockResetLink email={submittedEmail} />
          <p>
            <Link to="/login" className="text-primary underline">
              {t("forgotPassword.backToSignIn")}
            </Link>
          </p>
        </div>
      </main>
    )
  }

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <form
        noValidate
        onSubmit={form.handleSubmit(onSubmit)}
        className="flex w-full max-w-sm flex-col gap-4 text-sm"
      >
        <h1 className="text-lg font-medium">{t("forgotPassword.title")}</h1>
        <p className="text-muted-foreground">
          {t("forgotPassword.description")}
        </p>
        <Controller
          control={form.control}
          name="email"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>
                {t("forgotPassword.email")}
              </FieldLabel>
              <Input
                {...field}
                id={field.name}
                type="email"
                autoComplete="email"
                aria-invalid={fieldState.invalid}
              />
              <FieldError errors={[fieldState.error]} />
            </Field>
          )}
        />
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" disabled={isPending}>
          {t("forgotPassword.submit")}
        </Button>
        <p className="text-muted-foreground">
          <Link to="/login" className="text-primary underline">
            {t("forgotPassword.backToSignIn")}
          </Link>
        </p>
      </form>
    </main>
  )
}
