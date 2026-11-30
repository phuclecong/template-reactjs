import { Link, useNavigate, useSearchParams } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { useInvalidateAuthStore, useUpdatePassword } from "@refinedev/core"
import { useMemo, useState } from "react"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { Button } from "@workspace/ui/components/button"
import { Field, FieldError, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"

/** Mirrors `MIN_PASSWORD_LENGTH` in the API contract. */
const MIN_PASSWORD_LENGTH = 8

/**
 * The reason a reset failed. An invalid, expired, used, or superseded token is
 * the one case that gets the dedicated "request a new link" copy; everything
 * else (rejected password, rate limit, transport failure) reports what the API
 * actually said instead of blaming the link.
 */
function resetFailureMessage(
  error: unknown,
  invalidTokenMessage: string
): string {
  if (error instanceof Error) {
    const code = (error as Error & { code?: unknown }).code
    if (code !== "invalid_token" && error.message) return error.message
  }
  return invalidTokenMessage
}

/**
 * Completes a Password reset with the Reset token carried in the link's query
 * string. The token is read, never rendered, and submitted beside the new
 * password through Refine's `useUpdatePassword`. The auth provider owns the
 * session clear and the page owns navigation: on success it returns to sign-in
 * with a one-shot success notice; any failure shows one inline error and a way
 * back to request a new link. Nothing here reveals whether an account exists.
 */
export function ResetPasswordForm() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const invalidateAuthStore = useInvalidateAuthStore()
  const [searchParams] = useSearchParams()
  const token = searchParams.get("token") ?? ""
  const [failure, setFailure] = useState<string | null>(null)
  const invalidTokenMessage = t("resetPassword.invalidToken")

  const schema = useMemo(
    () =>
      z.object({
        newPassword: z
          .string()
          .min(1, t("validation.required"))
          .min(
            MIN_PASSWORD_LENGTH,
            t("validation.passwordMin", { min: MIN_PASSWORD_LENGTH })
          ),
      }),
    [t]
  )

  type ResetPasswordValues = z.infer<typeof schema>

  const { mutate: updatePassword, isPending } = useUpdatePassword<{
    token: string
    newPassword: string
  }>({
    mutationOptions: {
      // Replacing the default handlers suppresses Refine's toast/redirect and
      // keeps the outcome on the page.
      onSuccess: (result) => {
        if (typeof result !== "object" || result === null || !result.success) {
          const error =
            typeof result === "object" && result !== null && "error" in result
              ? result.error
              : undefined
          setFailure(resetFailureMessage(error, invalidTokenMessage))
          return
        }
        // The provider has already cleared the local session; invalidate the
        // cached auth store so `RedirectIfAuthed` cannot bounce the visitor
        // back to the Dashboard from a stale `auth.check`.
        void invalidateAuthStore()
        navigate("/login", {
          replace: true,
          state: { passwordReset: true },
        })
      },
      onError: () => {
        setFailure(invalidTokenMessage)
      },
    },
  })

  const form = useForm<ResetPasswordValues>({
    resolver: zodResolver(schema),
    defaultValues: { newPassword: "" },
  })

  function onSubmit(values: ResetPasswordValues) {
    setFailure(null)
    updatePassword({ token, newPassword: values.newPassword })
  }

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <form
        noValidate
        onSubmit={form.handleSubmit(onSubmit)}
        className="flex w-full max-w-sm flex-col gap-4 text-sm"
      >
        <h1 className="text-lg font-medium">{t("resetPassword.title")}</h1>
        <p className="text-muted-foreground">
          {t("resetPassword.description")}
        </p>
        <Controller
          control={form.control}
          name="newPassword"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>
                {t("resetPassword.newPassword")}
              </FieldLabel>
              <Input
                {...field}
                id={field.name}
                type="password"
                autoComplete="new-password"
                aria-invalid={fieldState.invalid}
              />
              <FieldError errors={[fieldState.error]} />
            </Field>
          )}
        />
        {failure ? (
          <div role="alert" className="flex flex-col gap-1">
            <p className="text-destructive">{failure}</p>
            <p>
              <Link to="/forgot-password" className="text-primary underline">
                {t("resetPassword.requestNew")}
              </Link>
            </p>
          </div>
        ) : null}
        <Button type="submit" disabled={isPending}>
          {t("resetPassword.submit")}
        </Button>
      </form>
    </main>
  )
}
