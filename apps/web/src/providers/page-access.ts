import { useCallback, useEffect, useMemo } from "react"
import {
  useCustom,
  useGetIdentity,
  useIsAuthenticated,
} from "@refinedev/core"
import { useQueryClient } from "@tanstack/react-query"
import type { components } from "@workspace/api/contract"
import { isAdministratorRoles } from "@workspace/api/policy"
import {
  resolveHomePageId,
  type EffectivePageAccess,
  type PageId,
} from "@workspace/api/page-access"

import { pageById } from "@/pages/registry"
import type { SessionUser } from "@/providers/auth-provider"
import { roleIdsOf } from "@/utils/role-titles"
import { apiUrl } from "@/utils/api-url"
import { setPageAccessSnapshot } from "./page-access-store"

/** Stable key so the save flow can invalidate exactly the Page access query. */
export const PAGE_ACCESS_QUERY_KEY = ["pages", "access"] as const

type PageSummary = components["schemas"]["PageSummary"]

/**
 * The single shared Page access query (ADR-0027), enabled only for an
 * authenticated session. The hook owns the request through `useCustom`, writes
 * the latest snapshot to the module store for the non-React
 * `accessControlProvider`, and re-runs `useCan` (`["access"]`) when it arrives.
 * On logout it clears the snapshot and removes the query so a stale session
 * never reports the previous User's access.
 */
export function usePageAccess() {
  const queryClient = useQueryClient()
  const { data: authData, isLoading: authLoading } = useIsAuthenticated()
  const { data: identity } = useGetIdentity<SessionUser>()
  const authenticated = authData?.authenticated === true

  const { query } = useCustom<PageSummary[]>({
    url: `${apiUrl}/pages`,
    method: "get",
    queryOptions: {
      queryKey: PAGE_ACCESS_QUERY_KEY,
      enabled: authenticated,
      staleTime: 0,
    },
  })

  const pages = query.data?.data ?? null
  const isAdministrator = isAdministratorRoles(roleIdsOf(identity?.roles ?? []))

  useEffect(() => {
    setPageAccessSnapshot(pages)
    if (pages !== null) {
      void queryClient.invalidateQueries({ queryKey: ["access"] })
    }
  }, [pages, queryClient])

  useEffect(() => {
    if (!authLoading && !authenticated) {
      setPageAccessSnapshot(null)
      void queryClient.removeQueries({ queryKey: PAGE_ACCESS_QUERY_KEY })
      void queryClient.invalidateQueries({ queryKey: ["access"] })
    }
  }, [authLoading, authenticated, queryClient])

  const invalidatePageAccess = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: PAGE_ACCESS_QUERY_KEY })
    void queryClient.invalidateQueries({ queryKey: ["access"] })
  }, [queryClient])

  const getAccess = useCallback(
    (pageId: PageId): EffectivePageAccess | null => {
      if (!pages) return null
      const summary = pages.find((page) => page.id === pageId)
      return summary?.access ?? null
    },
    [pages]
  )

  const homePath = useMemo(() => {
    if (!pages) return null
    const homeId = resolveHomePageId(pages)
    if (!homeId) return null
    return pageById(homeId).path
  }, [pages])

  return {
    pages,
    isLoading: authLoading || query.isLoading,
    isAdministrator,
    getAccess,
    invalidatePageAccess,
    homePath,
  }
}
