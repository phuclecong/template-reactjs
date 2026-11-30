import type { PublicUser } from "@workspace/api/service"
import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { useTranslation } from "react-i18next"

import { ProfilePageSkeleton } from "@/components/page-skeletons"
import { useCurrentUserProfile } from "./hooks/use-current-user-profile"

/** A labelled value row; static text, not a disabled input. */
function ReadOnlyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium break-words">{value}</dd>
    </div>
  )
}

function ProfileDetails({ profile }: { profile: PublicUser }) {
  const { t } = useTranslation()

  return (
    <section className="flex flex-col gap-4">
      <h2 className="font-medium">{t("profile.details")}</h2>
      <dl className="flex flex-col gap-3">
        <ReadOnlyRow label={t("profile.name")} value={profile.name} />
        <ReadOnlyRow label={t("profile.email")} value={profile.email} />
        <ReadOnlyRow label={t("profile.role")} value={profile.role.title} />
      </dl>
    </section>
  )
}

/**
 * The authenticated User's own Profile. This ticket is the read surface only:
 * the name is presented read-only pending the editing ticket (#115), and the
 * password section (#116) will sit below the Profile section. Both can be
 * added inside this layout without changing the read/error contract.
 */
export function ProfileView() {
  const { t } = useTranslation()
  const { profile, isLoading, isError, refetch } = useCurrentUserProfile()

  if (isLoading) return <ProfilePageSkeleton />

  return (
    <main className="flex max-w-lg flex-col gap-8 p-6 text-sm">
      <h1 className="text-lg font-medium">{t("profile.title")}</h1>
      {isError || !profile ? (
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
        <ProfileDetails profile={profile} />
      )}
    </main>
  )
}
