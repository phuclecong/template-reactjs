import type {
  LocalizedDescription,
  LocalizedText,
  PageAccessMode,
  PageIconName,
  PageId,
  PagePermissionLevel,
  PageSection,
  PageStatus,
  PageSubjectType,
} from "./page-definition"

export type {
  PageAccessMode,
  PageId,
  PagePermissionLevel,
  PageSubjectType,
} from "./page-definition"

/** A subject reference as stored on a Page definition or sent in a save request. */
export interface PageSubjectRef {
  type: PageSubjectType
  id: string
}

/** The stable string key for a Page subject: `"type:id"`. */
export function pageSubjectKey(type: PageSubjectType, id: string): string {
  return `${type}:${id}`
}

/** A permission entry: a subject plus the level it grants. */
export interface PagePermissionRef extends PageSubjectRef {
  level: PagePermissionLevel
}

/** The access fields of a stored Page definition (server and client agree). */
export interface PageAccessFields {
  id: PageId
  system: boolean
  status: PageStatus
  title: LocalizedText
  description: LocalizedDescription | null
  icon: PageIconName
  section: PageSection | null
  order: number
  isHome: boolean
  accessMode: PageAccessMode
  admins: PageSubjectRef[]
  permissions: PagePermissionRef[]
  createdAt: string
  updatedAt: string
  createdBy?: string | null
  updatedBy?: string | null
}

/** What a caller can do on one Page. `administer` is separate from `edit`. */
export interface EffectivePageAccess {
  view: boolean
  edit: boolean
  administer: boolean
}

/**
 * The effective access for `pageId` among a list of Page summaries, or null
 * when the Page is absent. Shared by the React hook and the non-React store.
 */
export function findEffectivePageAccess<
  T extends { id: PageId; access: EffectivePageAccess },
>(pages: readonly T[], pageId: PageId): EffectivePageAccess | null {
  return pages.find((page) => page.id === pageId)?.access ?? null
}

/** The identity an access decision is computed for. */
export interface PageAccessActor {
  userId: string
  /** Every Role id the actor currently holds, including inactive ones. */
  roleIds: readonly string[]
  isAdministrator: boolean
}

/**
 * True when the actor is one of the Page's admins: a User subject equal to the
 * actor, or an active held Role subject. The Administrator shortcut is handled
 * by {@link effectivePageAccess}; this helper is the pure admin-list check.
 */
export function isPageAdmin(
  page: Pick<PageAccessFields, "admins">,
  actor: PageAccessActor,
  isRoleActive: (roleId: string) => boolean
): boolean {
  return page.admins.some(
    (subject) =>
      (subject.type === "user" && subject.id === actor.userId) ||
      (subject.type === "role" &&
        actor.roleIds.includes(subject.id) &&
        isRoleActive(subject.id))
  )
}

/**
 * The single effective-access predicate used by both the API guards and the
 * client (ADR-0027). Rules, in order:
 * 1. An Administrator has Edit and may administer every Page.
 * 2. A Page admin has Edit and may administer that Page, even when public.
 * 3. A public Page grants Edit to every authenticated User.
 * 4. A private Page grants the strongest matching permission across the actor's
 *    direct User subject and every active held Role: `edit` beats `view`, Edit
 *    implies View, and no match means no access.
 * Inactive Roles contribute nothing.
 */
export function effectivePageAccess(
  page: Pick<PageAccessFields, "accessMode" | "admins" | "permissions">,
  actor: PageAccessActor,
  isRoleActive: (roleId: string) => boolean
): EffectivePageAccess {
  if (actor.isAdministrator) {
    return { view: true, edit: true, administer: true }
  }
  if (isPageAdmin(page, actor, isRoleActive)) {
    return { view: true, edit: true, administer: true }
  }
  if (page.accessMode === "public") {
    return { view: true, edit: true, administer: false }
  }

  let level: PagePermissionLevel | null = null
  for (const permission of page.permissions) {
    const matches =
      permission.type === "user"
        ? permission.id === actor.userId
        : actor.roleIds.includes(permission.id) && isRoleActive(permission.id)
    if (matches && (level === null || permission.level === "edit")) {
      level = permission.level
    }
  }

  if (level === null) {
    return { view: false, edit: false, administer: false }
  }
  return {
    view: true,
    edit: level === "edit",
    administer: false,
  }
}

/** The subset of a Page summary the home resolver needs. */
export interface PageAccessSummaryLike {
  id: PageId
  access: Pick<EffectivePageAccess, "view">
  isHome: boolean
  status: PageStatus
  section: PageSection | null
  order: number
}

/** Sidebar section order: `manage` before `preferences` (ADR-0028). */
const SECTION_RANK: Record<PageSection, number> = {
  manage: 0,
  preferences: 1,
}

/**
 * The resolved post-login / No-access destination (ADR-0014, ADR-0028): the
 * `isHome` Page when it is published and viewable, otherwise the first
 * published, viewable Page **in navigation** (a navigation Page has a section)
 * ordered by section, then `order`, then slug. The Home Page itself may be
 * section-less; only the fallback is restricted to navigation Pages.
 */
export function resolveHomePageId(
  summaries: ReadonlyArray<PageAccessSummaryLike>
): PageId | null {
  const home = summaries.find(
    (summary) =>
      summary.isHome && summary.status === "published" && summary.access.view
  )
  if (home) return home.id

  const fallback = summaries
    .filter(
      (
        summary
      ): summary is PageAccessSummaryLike & { section: PageSection } =>
        summary.status === "published" &&
        summary.access.view &&
        summary.section !== null
    )
    .sort(
      (a, b) =>
        SECTION_RANK[a.section] - SECTION_RANK[b.section] ||
        a.order - b.order ||
        a.id.localeCompare(b.id)
    )
  return fallback[0]?.id ?? null
}
