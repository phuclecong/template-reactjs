import { Outlet, useLocation } from "react-router-dom"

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
