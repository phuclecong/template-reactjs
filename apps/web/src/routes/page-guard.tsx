import { Navigate, Outlet, useParams } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { resolveLocalizedText } from "@workspace/api/page-definition"

import { PageNotImplemented } from "@/components/page-not-implemented"
import {
  PageRouteSkeleton,
  PagesPageSkeleton,
} from "@/components/page-skeletons"
import { RetryableLazy } from "@/components/retryable-lazy"
import { NoAccessPage } from "@/pages/no-access"
import {
  hasPageComponent,
  loadPageComponent,
} from "@/pages/page-components"
import { usePageAccess } from "@/providers/page-access"

/**
 * The governed catch-all for `/{slug}/*` (ADR-0028). It resolves the slug
 * against the shared Page access snapshot — never a second Pages query — and:
 *
 * - paints a neutral in-shell skeleton while the snapshot resolves;
 * - renders No-access at the same URL for an unknown or deleted slug;
 * - checks View before importing anything, so a denied Page component chunk is
 *   never requested;
 * - renders a distinct "not implemented" surface for a viewable Published Page
 *   whose component is missing from this build;
 * - otherwise renders the Page's lazy component behind the shared chunk error
 *   boundary and retry, keyed by slug so navigation mounts a fresh component.
 *
 * Nested paths under a Page resolve to that Page; explicit static routes are
 * declared as siblings and win by React Router ranking.
 */
export function DynamicPageRoute() {
  const { slug } = useParams<{ slug: string }>()
  const { isLoading, pages, getAccess } = usePageAccess()
  const { i18n } = useTranslation()
  const language = i18n.resolvedLanguage ?? i18n.language

  if (isLoading) return <PageRouteSkeleton />

  const page = slug
    ? pages?.find((summary) => summary.id === slug)
    : undefined
  if (!slug || !page) return <NoAccessPage pageId={slug ?? null} />

  if (!getAccess(page.id)?.view) return <NoAccessPage pageId={page.id} />

  if (!hasPageComponent(page.id)) {
    return (
      <PageNotImplemented
        title={resolveLocalizedText(page.title, language)}
      />
    )
  }

  return (
    <RetryableLazy
      // A route change reuses this component position; the key makes React
      // mount the new Page's lazy component instead of keeping the previous.
      key={page.id}
      loader={() => loadPageComponent(page.id)}
      props={{}}
      fallback={<PageRouteSkeleton />}
    />
  )
}

/**
 * Guard for the `/pages` table (ADR-0028). It never redirects: while the access
 * query resolves it paints the Pages skeleton, then an Administrator or a
 * caller who administers at least one Page gets the route (the table itself
 * filters non-Administrators to administered Pages). Everyone else receives the
 * generic in-shell No-access page.
 */
export function PagesAdminRoute() {
  const { isAdministrator, isLoading, pages } = usePageAccess()

  if (isLoading) return <PagesPageSkeleton />
  if (isAdministrator) return <Outlet />
  if (pages?.some((page) => page.access.administer)) return <Outlet />

  return <NoAccessPage pageId={null} />
}

/**
 * The `/` home route (ADR-0028). While access resolves it paints a neutral
 * skeleton frame; then the resolved home Page is navigated to with `replace`,
 * or — when no Page is accessible — the generic in-shell No-access page renders
 * at `/` with its Profile link.
 */
export function HomeRedirect() {
  const { isLoading, homePath } = usePageAccess()

  if (isLoading) {
    return (
      <div className="flex flex-col gap-6 p-6" aria-hidden="true">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-8 w-full" />
      </div>
    )
  }
  if (homePath) return <Navigate to={homePath} replace />

  return <NoAccessPage pageId={null} />
}
