import type { components } from "@workspace/api/contract"
import { resolveHomePageId } from "@workspace/api/page-access"

import { pageById } from "@/pages/registry"
import { getAuthToken } from "@/providers/auth-provider"
import { apiUrl } from "@/utils/api-url"
import { ensureMockWorker } from "@/utils/mock-worker"

/** The default post-login destination the auth provider reports. */
const DEFAULT_REDIRECT = "/dashboard"

type PageSummary = components["schemas"]["PageSummary"]

/**
 * Resolves the post-login destination (ADR-0014, ADR-0027). An explicit
 * redirect other than the default `/dashboard` is honored unchanged — the route
 * guard decides access to it. Otherwise the shared home rule runs: start the
 * mock worker, read the caller's Page access with the fresh session token, and
 * return the resolved home Page (Dashboard when viewable, else the first
 * accessible Page in navigation order), or `/` when no Page is accessible.
 * Any failure falls back to `/dashboard` so the seeded Administrator and member
 * keep landing there and the existing login helpers stay stable.
 */
export async function resolvePostLoginPath(explicit?: string): Promise<string> {
  if (explicit && explicit !== DEFAULT_REDIRECT) return explicit

  try {
    await ensureMockWorker()
    const token = getAuthToken()
    const response = await fetch(`${apiUrl}/pages`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    })
    if (!response.ok) return DEFAULT_REDIRECT

    const pages = (await response.json()) as PageSummary[]
    if (!Array.isArray(pages)) return DEFAULT_REDIRECT

    const homeId = resolveHomePageId(pages)
    if (!homeId) return "/"
    return pageById(homeId).path
  } catch {
    return DEFAULT_REDIRECT
  }
}
