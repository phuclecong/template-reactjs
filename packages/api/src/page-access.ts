/**
 * The five governed Pages, in navigation order (ADR-0027). This is the single
 * source of truth for the stable slug ids the Page records are seeded under;
 * the web registry and the effective-access predicate both consume it.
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

/** Whether a Page is open to every signed-in User or restricted. */
export type PageAccessMode = "public" | "private"

/** A Page permission's level; `edit` implies `view`. */
export type PagePermissionLevel = "view" | "edit"

/** A Page admin or permission holder is either a User or a Role. */
export type PageSubjectType = "user" | "role"

/** A subject reference as stored on a Page record or sent in a save request. */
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

/** The stored shape of a Page access record (server and client agree on it). */
export interface PageRecordShape {
  id: PageId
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
  T extends { id: PageId; access: EffectivePageAccess }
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
  page: Pick<PageRecordShape, "admins">,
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
  page: Pick<PageRecordShape, "accessMode" | "admins" | "permissions">,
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
        : actor.roleIds.includes(permission.id) &&
          isRoleActive(permission.id)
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
}

/**
 * The resolved post-login / No-access destination: Dashboard when it is
 * viewable, otherwise the first accessible Page in navigation order, otherwise
 * null (no accessible Page).
 */
export function resolveHomePageId(
  summaries: ReadonlyArray<PageAccessSummaryLike>
): PageId | null {
  const byId = new Map(summaries.map((summary) => [summary.id, summary]))
  if (byId.get("dashboard")?.access.view) return "dashboard"
  for (const id of PAGE_IDS.filter((id) => id !== "dashboard")) {
    if (byId.get(id)?.access.view) return id
  }
  return null
}
