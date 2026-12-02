import type { components } from "@workspace/api/contract"
import { resolveHomePageId } from "@workspace/api/page-access"

import { getAuthToken } from "@/providers/auth-provider"
import { apiUrl } from "@/utils/api-url"
import { ensureMockWorker } from "@/utils/mock-worker"

/** The default post-login destination the auth provider reports. */
const DEFAULT_REDIRECT = "/dashboard"

type PageSummary = components["schemas"]["PageSummary"]

/**
 * Resolves the post-login destination (ADR-0014, ADR-0028). An explicit
 * redirect other than the default `/dashboard` is honored unchanged — the route
 * guard decides access to it. Otherwise the shared home rule runs: start the
 * mock worker, read the caller's Page access with the fresh session token, and
 * return `/{slug}` for the resolved home Page (the DB Home Page when viewable,
 * else the first accessible Published Page in navigation order), or `/` when no
 * Page is accessible. Falling back to `/` on failure lets the in-app home rule
 * run rather than pinning the destination to the old static Dashboard slug.
 */
export async function resolvePostLoginPath(explicit?: string): Promise<string> {
  if (explicit && explicit !== DEFAULT_REDIRECT) return explicit

  try {
    await ensureMockWorker()
    const token = getAuthToken()
    const response = await fetch(`${apiUrl}/pages`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    })
    if (!response.ok) return "/"

    const pages = (await response.json()) as PageSummary[]
    if (!Array.isArray(pages)) return "/"

    const homeId = resolveHomePageId(pages)
    return homeId ? `/${homeId}` : "/"
  } catch {
    return "/"
  }
}
