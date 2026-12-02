import { useTranslation } from "react-i18next"
import type { PageId } from "@workspace/api/page-access"
import { resolveLocalizedText } from "@workspace/api/page-definition"
import { buttonVariants } from "@workspace/ui/components/button"

import { IntentLink } from "@/components/intent-link"
import { usePageAccess } from "@/providers/page-access"

/**
 * The in-shell No-access page (ADR-0028). Rendered by the route guard at the
 * requested URL — never as a redirect — so a signed-in User who cannot view a
 * Page understands why it did not open. When the slug belongs to a known Page
 * definition its localized title is used; an unknown or deleted slug falls back
 * to the generic body. It keeps the shell and offers the resolved home link (or
 * Profile when no Page is accessible).
 */
export function NoAccessPage({ pageId }: { pageId: PageId | null }) {
  const { t, i18n } = useTranslation()
  const { pages, homePath } = usePageAccess()
  const language = i18n.resolvedLanguage ?? i18n.language

  const page = pageId
    ? pages?.find((summary) => summary.id === pageId)
    : undefined
  const homePage = homePath
    ? pages?.find((summary) => `/${summary.id}` === homePath)
    : undefined
  const destination = homePath ?? "/profile"
  const destinationLabel = homePage
    ? t("noAccess.goHome", {
        page: resolveLocalizedText(homePage.title, language),
      })
    : t("noAccess.goProfile")

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-semibold">{t("noAccess.title")}</h1>
      <p className="max-w-md text-muted-foreground">
        {page
          ? t("noAccess.body", {
              page: resolveLocalizedText(page.title, language),
            })
          : t("noAccess.bodyGeneric")}
      </p>
      <IntentLink
        to={destination}
        className={buttonVariants({ variant: "default", size: "default" })}
      >
        {destinationLabel}
      </IntentLink>
    </div>
  )
}
