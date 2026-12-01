import { useTranslation } from "react-i18next"
import type { PageId } from "@workspace/api/page-access"
import { buttonVariants } from "@workspace/ui/components/button"

import { IntentLink } from "@/components/intent-link"
import { pageById, pageForPathname } from "@/pages/registry"
import { usePageAccess } from "@/providers/page-access"

/**
 * The in-shell No-access page (ADR-0027). Rendered by the route guard at the
 * requested URL — never as a redirect — so a signed-in User who cannot view a
 * Page understands why it did not open. It keeps the shell and offers a route
 * to the resolved home (or Profile when no Page is accessible).
 */
export function NoAccessPage({ pageId }: { pageId: PageId | null }) {
  const { t } = useTranslation()
  const { homePath } = usePageAccess()
  const page = pageId ? pageById(pageId) : null
  const homePage = homePath ? pageForPathname(homePath) : undefined
  const destination = homePath ?? "/profile"
  const destinationLabel = homePage
    ? t("noAccess.goHome", { page: t(homePage.labelKey) })
    : t("noAccess.goProfile")

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-semibold">{t("noAccess.title")}</h1>
      <p className="max-w-md text-muted-foreground">
        {page
          ? t("noAccess.body", { page: t(page.labelKey) })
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
