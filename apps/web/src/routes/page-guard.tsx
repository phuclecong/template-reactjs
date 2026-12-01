import { Navigate, Outlet, useLocation } from "react-router-dom"
import { Skeleton } from "@workspace/ui/components/skeleton"

import { PagesPageSkeleton } from "@/components/page-skeletons"
import { pageForPathname } from "@/pages/registry"
import { NoAccessPage } from "@/pages/no-access"
import { usePageAccess } from "@/providers/page-access"

/**
 * Pathless guard for the five governed routes (ADR-0027). It resolves the
 * current pathname to a Page, renders the route when the caller has View, and
 * otherwise renders the in-shell No-access page at the requested URL — it never
 * redirects. While the access query resolves the route's own Suspense fallback
 * (the Page skeleton) paints, so the route chunk and its error boundary load
 * eagerly and a denied caller only ever sees the skeleton, never Page data.
 * Profile and auth routes live outside this guard.
 */
export function GovernedPageGuard() {
  const { pathname } = useLocation()
  const { isLoading, getAccess } = usePageAccess()
  const page = pageForPathname(pathname)

  if (!page) return <Outlet />
  if (isLoading) return <Outlet />

  const access = getAccess(page.id)
  if (access?.view) return <Outlet />

  return <NoAccessPage pageId={page.id} />
}

/**
 * Administrator-only guard for the ungoverned `/pages` table (ADR-0027). It
 * never redirects: while the access query resolves it paints the Pages skeleton,
 * then an Administrator gets the route and everyone else the generic in-shell
 * No-access page.
 */
export function AdminOnlyRoute() {
  const { isAdministrator, isLoading } = usePageAccess()

  if (isLoading) return <PagesPageSkeleton />
  if (isAdministrator) return <Outlet />

  return <NoAccessPage pageId={null} />
}

/**
 * The `/` home route (ADR-0027). While access resolves it paints the Pages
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
