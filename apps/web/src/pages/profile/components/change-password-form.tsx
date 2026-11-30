import { useMemo } from "react"
import type { components } from "@workspace/api/contract"
import { useTranslation } from "react-i18next"
import { useCustomMutation, type HttpError } from "@refinedev/core"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import { Button } from "@workspace/ui/components/button"
import { Field, FieldError, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"
import { apiUrl } from "@/utils/api-url"
import { describeError } from "@/utils/http-error"

type PasswordPayload = components["schemas"]["PasswordUpdateRequest"]

export function ChangePasswordForm() {
  const { t } = useTranslation()

  const schema = useMemo(
    () =>
      z.object({
        currentPassword: z.string().min(1, t("validation.required")),
        newPassword: z.string().min(1, t("validation.required")),
      }),
    [t]
  )

  type ChangePasswordValues = z.infer<typeof schema>

  const form = useForm<ChangePasswordValues>({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: "", newPassword: "" },
  })

  const passwordMutation = useCustomMutation<
    { id?: string },
    HttpError,
    PasswordPayload
  >({})

  function onSubmit(values: ChangePasswordValues) {
    passwordMutation.mutate(
      {
        url: `${apiUrl}/password`,
        method: "put",
        values,
        successNotification: {
          message: t("profile.password.success"),
          type: "success",
        },
        errorNotification: (error) => ({
          message: t("profile.password.failed"),
          type: "error",
          description: describeError(error),
        }),
      },
      {
        onSuccess: () => {
          form.reset()
        },
      }
    )
  }

  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-medium">{t("profile.password.title")}</h2>
      <form
        noValidate
        onSubmit={form.handleSubmit(onSubmit)}
        className="flex flex-col gap-3"
      >
        <Controller
          control={form.control}
          name="currentPassword"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>
                {t("profile.password.current")}
              </FieldLabel>
              <Input
                {...field}
                id={field.name}
                type="password"
                autoComplete="current-password"
                aria-invalid={fieldState.invalid}
              />
              <FieldError errors={[fieldState.error]} />
            </Field>
          )}
        />
        <Controller
          control={form.control}
          name="newPassword"
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor={field.name}>
                {t("profile.password.new")}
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
        <div>
          <Button type="submit" disabled={passwordMutation.mutation.isPending}>
            {t("profile.password.submit")}
          </Button>
        </div>
      </form>
    </section>
  )
}
