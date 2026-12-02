/**
 * The shared Page-definition vocabulary (ADR-0028). It owns the slug shape,
 * the seeded and reserved slugs, the curated icon allowlist, the sidebar
 * sections and validation limits, and the localized-text shape the API and the
 * web client both use. Browser-safe: no `node:fs`, no `msw`, no lucide import.
 */

/** A Page slug: lowercase kebab-case, at least one segment. */
export const PAGE_SLUG_PATTERN = "^[a-z0-9]+(?:-[a-z0-9]+)*$"

const PAGE_SLUG_REGEX = new RegExp(PAGE_SLUG_PATTERN)

/** A Page's stable slug id. Uniqueness and existence live in the database. */
export type PageId = string

/** True when `value` is a string shaped like a Page slug. */
export function isPageSlug(value: unknown): value is PageId {
  return typeof value === "string" && PAGE_SLUG_REGEX.test(value)
}

/** The five seeded Page slugs, in their navigation order. */
export const PAGE_SEEDED_SLUGS = [
  "dashboard",
  "tasks",
  "users",
  "roles",
  "settings",
] as const

/**
 * Slugs that never resolve to a Page: the seeded Pages, the authentication and
 * Profile routes, `/pages`, and `/api`. Creation rejects them.
 */
export const RESERVED_SLUGS: readonly string[] = [
  ...PAGE_SEEDED_SLUGS,
  "login",
  "register",
  "forgot-password",
  "reset-password",
  "profile",
  "pages",
  "api",
]

/** True when a slug is reserved and must not be used by a new Page. */
export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.includes(slug)
}

/**
 * The curated icon allowlist. Names are kebab-case to match the web's icon map;
 * the API never imports an icon library.
 */
export const PAGE_ICON_NAMES = [
  "layout-dashboard",
  "clipboard-list",
  "users",
  "shield",
  "settings",
  "home",
  "folder",
  "file-text",
  "chart-bar",
  "calendar",
  "bell",
  "mail",
  "book-open",
] as const

export type PageIconName = (typeof PAGE_ICON_NAMES)[number]

/** The two sidebar groupings; a Page with no section is absent from navigation. */
export const PAGE_SECTIONS = ["manage", "preferences"] as const

export type PageSection = (typeof PAGE_SECTIONS)[number]

export const PAGE_STATUSES = ["draft", "published"] as const

export type PageStatus = (typeof PAGE_STATUSES)[number]

/**
 * Page access vocabulary (ADR-0027). Defined once here so the API guards, the
 * web client, and the zod schemas cannot drift; `schemas.ts` uses these lists
 * as its runtime enum validators.
 */

/** Whether a Page is open to every signed-in User or restricted. */
export const PAGE_ACCESS_MODES = ["public", "private"] as const

export type PageAccessMode = (typeof PAGE_ACCESS_MODES)[number]

/** A Page permission's level; `edit` implies `view`. */
export const PAGE_PERMISSION_LEVELS = ["view", "edit"] as const

export type PagePermissionLevel = (typeof PAGE_PERMISSION_LEVELS)[number]

/** A Page admin or permission holder is either a User or a Role. */
export const PAGE_SUBJECT_TYPES = ["user", "role"] as const

export type PageSubjectType = (typeof PAGE_SUBJECT_TYPES)[number]

export const PAGE_TITLE_MAX = 100
export const PAGE_DESCRIPTION_MAX = 500
export const PAGE_ORDER_MIN = 0
export const PAGE_ORDER_MAX = 999

/**
 * Page endpoint-claim vocabulary (ADR-0028), shared by the web manifests and
 * the API's claim resolver. It lives here so a manifest can import the types
 * without a runtime dependency on the generator or the API server.
 */

/** The HTTP verbs a manifest may claim. */
export const PAGE_ENDPOINT_METHODS = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
] as const

export type PageEndpointMethod = (typeof PAGE_ENDPOINT_METHODS)[number]

/** The level a Page grants for an endpoint. `edit` implies `view`. */
export type PageEndpointLevel = "view" | "edit"

/** One endpoint claim as declared inside a Page manifest. */
export interface PageEndpointClaim {
  method: PageEndpointMethod
  /** An absolute API path; `{id}` or `:id` segments are wildcards. */
  path: string
  level: PageEndpointLevel
}

/** A Custom Page's endpoint manifest, declared in `page.config.ts`. */
export interface PageManifest {
  slug: string
  endpoints: readonly PageEndpointClaim[]
}

/** A title with a required English value and an optional Vietnamese one. */
export interface LocalizedText {
  en: string
  vi?: string
}

/** A description whose locales are both optional; the whole value may be null. */
export interface LocalizedDescription {
  en?: string
  vi?: string
}

/**
 * Resolves localized text for a language, falling back `vi -> en`. Returns an
 * empty string only when neither locale is present, so callers never render a
 * blank label for a value the resolver receives.
 */
export function resolveLocalizedText(
  text: LocalizedText | LocalizedDescription | null | undefined,
  language: string
): string {
  if (!text) return ""
  if (language === "vi") return text.vi ?? text.en ?? ""
  return text.en ?? text.vi ?? ""
}
