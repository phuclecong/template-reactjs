import type { components } from "@workspace/api/contract"
import {
  findEffectivePageAccess,
  type EffectivePageAccess,
  type PageId,
} from "@workspace/api/page-access"

/**
 * Module-level snapshot of the shared Page access query (ADR-0027). The React
 * query hook owns the request and writes the latest `PageSummary[]` here; the
 * non-React `accessControlProvider` reads it synchronously. A null snapshot
 * means the query has not resolved (or the session ended), and every caller
 * treats that as "cannot".
 */
type PageSummary = components["schemas"]["PageSummary"]

let snapshot: PageSummary[] | null = null

/** Replaces the snapshot; pass `null` to clear it (logout / no session). */
export function setPageAccessSnapshot(pages: PageSummary[] | null): void {
  snapshot = pages
}

/** The caller's effective access for one Page, or null while unresolved. */
export function getPageAccess(pageId: PageId): EffectivePageAccess | null {
  if (snapshot === null) return null
  return findEffectivePageAccess(snapshot, pageId)
}
