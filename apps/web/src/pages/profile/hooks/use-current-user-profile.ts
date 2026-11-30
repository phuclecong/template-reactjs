import { useCustom } from "@refinedev/core"
import type { PublicUser } from "@workspace/api/service"

import { apiUrl } from "@/utils/api-url"

/** Stable key so the Profile page (and the future edit flow) can invalidate it. */
export const CURRENT_USER_QUERY_KEY = ["profile", "me"] as const

/**
 * Reads the authenticated User from `GET /users/me`. Refine owns the request
 * through `useCustom`; the caller is resolved from the session token by the
 * API, so this hook never passes a User id.
 */
export function useCurrentUserProfile() {
  const { query } = useCustom<PublicUser>({
    url: `${apiUrl}/users/me`,
    method: "get",
    queryOptions: {
      queryKey: CURRENT_USER_QUERY_KEY,
      staleTime: 0,
    },
  })

  return {
    profile: query.data?.data,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  }
}
