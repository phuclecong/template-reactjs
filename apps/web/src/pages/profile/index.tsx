import { useMemo } from "react"
import type { components } from "@workspace/api/contract"
import type { PublicUser } from "@workspace/api/service"
import {
  useCustomMutation,
  useInvalidateAuthStore,
  type HttpError,
} from "@refinedev/core"
import { useQueryClient } from "@tanstack/react-query"
import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm, useWatch } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { z } from "zod"
import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Field, FieldError, FieldLabel } from "@workspace/ui/components/field"
import { Input } from "@workspace/ui/components/input"

import { ProfileSectionSkeleton } from "@/components/page-skeletons"
import { updateSessionUser } from "@/providers/auth-provider"
import { apiUrl } from "@/utils/api-url"
import { describeError } from "@/utils/http-error"
import { formatRoleTitles } from "@/utils/role-titles"
import { ChangePasswordForm } from "./components/change-password-form"
import {
  CURRENT_USER_QUERY_KEY,
  useCurrentUserProfile,
} from "./hooks/use-current-user-profile"

/** A labelled value row; static text, not a disabled input. */
function ReadOnlyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium break-words">{value}</dd>
    </div>
  )
}

type ProfilePayload = components["schemas"]["UpdateProfileRequest"]

/**
 * The editable name. Validation runs on the trimmed value so whitespace-only
 * input cannot blank out the User's identity; the payload is trimmed once more
 * before it leaves the client.
 */
function ProfileNameForm({ profile }: { profile: PublicUser }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const invalidateAuthStore = useInvalidateAuthStore()

  const schema = useMemo(
    () =>
      z.object({
        name: z
          .string()
          .refine((value) => value.trim().length > 0, t("validation.required"))
          .refine((value) => value.trim().length <= 100, t("profile.nameMax")),
      }),
    [t]
  )

  type ProfileValues = z.infer<typeof schema>

  const form = useForm<ProfileValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: profile.name },
  })

  // Save is a no-op when the trimmed value matches the baseline, so appending
  // or removing whitespace does not enable it. The baseline follows
  // `form.reset` after a successful save along with `formState.defaultValues`.
  const nameValue = useWatch({ control: form.control, name: "name" })
  const baselineName = form.formState.defaultValues?.name ?? profile.name
  const matchesBaseline = nameValue.trim() === baselineName.trim()

  const { mutate, mutation } = useCustomMutation<
    PublicUser,
    HttpError,
    ProfilePayload
  >({})

  function onSubmit(values: ProfileValues) {
    mutate(
      {
        // A self-service write by identity, not a resource edit: Members hold
        // no update permission on the Users resource.
        url: `${apiUrl}/users/me`,
        method: "patch",
        values: { name: values.name.trim() },
        successNotification: {
          message: t("profile.saveSuccess"),
          type: "success",
        },
        errorNotification: (error) => ({
          message: t("profile.saveFailed"),
          type: "error",
          description: describeError(error),
        }),
      },
      {
        onSuccess: (result) => {
          const updated = result.data
          // Replace the cached identity so the shell footer updates, then
          // invalidate the auth store (check/identity/permissions) and the
          // profile read. No reload or re-login.
          updateSessionUser(updated)
          void invalidateAuthStore()
          void queryClient.invalidateQueries({
            queryKey: CURRENT_USER_QUERY_KEY,
          })
          form.reset({ name: updated.name })
        },
      }
    )
  }

  return (
    <form
      noValidate
      onSubmit={form.handleSubmit(onSubmit)}
      className="flex flex-col gap-3"
    >
      <Controller
        control={form.control}
        name="name"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid}>
            <FieldLabel htmlFor={field.name}>{t("profile.name")}</FieldLabel>
            <Input
              {...field}
              id={field.name}
              autoComplete="name"
              aria-invalid={fieldState.invalid}
            />
            <FieldError errors={[fieldState.error]} />
          </Field>
        )}
      />
      <div>
        <Button
          type="submit"
          disabled={
            !form.formState.isDirty || mutation.isPending || matchesBaseline
          }
        >
          {t("profile.save")}
        </Button>
      </div>
    </form>
  )
}

function ProfileDetails({ profile }: { profile: PublicUser }) {
  const { t } = useTranslation()

  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-medium">{t("profile.details")}</h2>
      <ProfileNameForm profile={profile} />
      <dl className="flex flex-col gap-3">
        <ReadOnlyRow label={t("profile.email")} value={profile.email} />
        <ReadOnlyRow
          label={t("profile.roles")}
          // Sort defensively: the API already orders Roles by title.
          value={formatRoleTitles(profile.roles)}
        />
      </dl>
    </section>
  )
}

/**
 * The authenticated User's own Profile: an editable name and read-only email
 * and Role. The password section is gated on the loaded `hasPassword`: a
 * Google-only User sees an explanation instead of a form that could never
 * succeed. Nothing password-related renders until the profile read resolves.
 */
export function ProfileView() {
  const { t } = useTranslation()
  const { profile, isLoading, isError, refetch } = useCurrentUserProfile()

  return (
    <main className="flex max-w-lg flex-col gap-8 p-6 text-sm">
      <h1 className="text-lg font-medium">{t("profile.title")}</h1>
      {isLoading ? (
        <ProfileSectionSkeleton />
      ) : isError || !profile ? (
        <Card role="alert">
          <CardHeader>
            <CardTitle>{t("profile.error")}</CardTitle>
          </CardHeader>
          <CardContent>
            <Button variant="outline" onClick={() => void refetch()}>
              {t("profile.retry")}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <ProfileDetails profile={profile} />
          {profile.hasPassword ? (
            <ChangePasswordForm />
          ) : (
            <section className="flex flex-col gap-2">
              <h2 className="font-medium">{t("profile.googleOnly.title")}</h2>
              <p className="text-muted-foreground">
                {t("profile.googleOnly.body")}
              </p>
            </section>
          )}
        </>
      )}
    </main>
  )
}
