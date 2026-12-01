/**
 * The five governed Pages, in navigation order (ADR-0027). This is the single
 * source of truth for the stable slug ids the Page records are seeded under;
 * the web registry and the future effective-access predicate both consume it.
 */
export const PAGE_IDS = [
  "dashboard",
  "tasks",
  "users",
  "roles",
  "settings",
] as const

/** A governed Page's stable slug id, matching the seeded Page records. */
export type PageId = (typeof PAGE_IDS)[number]
