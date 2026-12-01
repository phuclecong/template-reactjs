import {
  pages,
  roles,
  userRoleIds,
  users,
  type PageEntity,
  type UserEntity,
} from "./collections"
import {
  effectivePageAccess,
  isPageAdmin,
  PAGE_IDS,
  type EffectivePageAccess,
  type PageAccessMode,
  type PageId,
  type PagePermissionLevel,
  type PagePermissionRef,
  type PageSubjectRef,
  type PageSubjectType,
} from "./page-access"
import { ADMIN_ROLE_ID, isAdministratorRoles } from "./policy"
import type { RoleStatus } from "./schemas"

/**
 * Server-side Page access service (ADR-0027): the read, validation, and atomic
 * replacement behind the three Page endpoints. Browser-safe like the other
 * data modules (no `node:fs`, no `msw`, no top-level `await`), so the mock
 * worker bundles it together with the handlers.
 */

export interface PageSubjectProjection {
  type: PageSubjectType
  id: string
  name: string
  status?: RoleStatus
}

export interface PagePermissionProjection extends PageSubjectProjection {
  level: PagePermissionLevel
}

export interface PageSubjectOptionsProjection {
  users: Array<{ type: "user"; id: string; name: string }>
  roles: Array<{
    type: "role"
    id: string
    name: string
    status: RoleStatus
  }>
}

export interface PageProjection {
  id: PageId
  accessMode: PageAccessMode
  admins: PageSubjectProjection[]
  permissions: PagePermissionProjection[]
  subjectOptions: PageSubjectOptionsProjection
  createdAt: string
  updatedAt: string
  createdBy: string | null
  updatedBy: string | null
}

export interface PageSummaryProjection {
  id: PageId
  access: EffectivePageAccess
  settings: PageProjection | null
}

export type ReplacePageResult =
  | { ok: true; page: PageProjection }
  | { ok: false; status: number; code: string; message: string }

function findPage(pageId: PageId): PageEntity | undefined {
  return pages.findFirst((query) => query.where({ id: pageId }))
}

function isActorAdministrator(actor: UserEntity): boolean {
  return isAdministratorRoles(userRoleIds(actor))
}

function isRoleActive(roleId: string): boolean {
  return roles.findFirst((query) => query.where({ id: roleId }))?.status ===
    "active"
}

function actorShape(actor: UserEntity) {
  return {
    userId: actor.id,
    roleIds: userRoleIds(actor),
    isAdministrator: isActorAdministrator(actor),
  }
}

/** The caller's effective access resolver for one governed Page. */
export function pageAccessOf(
  actor: UserEntity
): (pageId: PageId) => EffectivePageAccess {
  return (pageId) => {
    const page = findPage(pageId)
    if (!page) return { view: false, edit: false, administer: false }
    return effectivePageAccess(page, actorShape(actor), isRoleActive)
  }
}

/** True when the caller is a stored Page admin of the given Page. */
export function isPageAdminOf(actor: UserEntity, pageId: PageId): boolean {
  const page = findPage(pageId)
  if (!page) return false
  return isPageAdmin(page, actorShape(actor), isRoleActive)
}

function projectSubject(
  subject: PageSubjectRef
): PageSubjectProjection | null {
  if (subject.type === "user") {
    const user = users.findFirst((query) => query.where({ id: subject.id }))
    if (!user) return null
    // Tolerated in storage, but omitted from projections so the list of Page
    // admins/permissions stays meaningful for story 23.
    if (userRoleIds(user).includes(ADMIN_ROLE_ID)) return null
    return { type: "user", id: subject.id, name: user.name }
  }

  const role = roles.findFirst((query) => query.where({ id: subject.id }))
  if (!role) return null
  return { type: "role", id: subject.id, name: role.title, status: role.status }
}

function projectPermission(
  permission: PagePermissionRef
): PagePermissionProjection | null {
  const subject = projectSubject(permission)
  if (!subject) return null
  return { ...subject, level: permission.level }
}

function projectSubjectOptions(): PageSubjectOptionsProjection {
  return {
    users: users
      .all()
      .filter((user) => !userRoleIds(user).includes(ADMIN_ROLE_ID))
      .map((user) => ({ type: "user" as const, id: user.id, name: user.name })),
    roles: roles
      .all()
      .filter((role) => role.id !== ADMIN_ROLE_ID && role.status === "active")
      .map((role) => ({
        type: "role" as const,
        id: role.id,
        name: role.title,
        status: role.status,
      })),
  }
}

export function projectPage(page: PageEntity): PageProjection {
  return {
    id: page.id as PageId,
    accessMode: page.accessMode,
    admins: page.admins
      .map(projectSubject)
      .filter((subject): subject is PageSubjectProjection => subject !== null),
    permissions: page.permissions
      .map(projectPermission)
      .filter(
        (permission): permission is PagePermissionProjection =>
          permission !== null
      ),
    subjectOptions: projectSubjectOptions(),
    createdAt: page.createdAt,
    updatedAt: page.updatedAt,
    createdBy: page.createdBy ?? null,
    updatedBy: page.updatedBy ?? null,
  }
}

/**
 * Pages where the stored `admins` array contains exactly one entry and it
 * matches this subject. The seeded Administrator Role is a different subject,
 * so a Page whose admins include it is never orphaned by deleting another
 * subject.
 */
export function solePageAdminPages(
  type: PageSubjectType,
  id: string
): PageId[] {
  return pages
    .all()
    .filter(
      (page) =>
        page.admins.length === 1 &&
        page.admins[0]!.type === type &&
        page.admins[0]!.id === id
    )
    .map((page) => page.id as PageId)
}

/**
 * Removes a deleted User or Role from every Page's admins and permissions,
 * touching only the records that actually referenced it. Each changed record
 * records the deletion actor and a fresh `updatedAt`.
 */
export async function removeSubjectFromAllPages(
  type: PageSubjectType,
  id: string,
  actorId: string
): Promise<void> {
  for (const page of pages.all()) {
    const hadAdmin = page.admins.some(
      (subject) => subject.type === type && subject.id === id
    )
    const hadPermission = page.permissions.some(
      (subject) => subject.type === type && subject.id === id
    )
    if (!hadAdmin && !hadPermission) continue

    await pages.update(page, {
      data(draft) {
        draft.admins = draft.admins.filter(
          (subject) => !(subject.type === type && subject.id === id)
        )
        draft.permissions = draft.permissions.filter(
          (subject) => !(subject.type === type && subject.id === id)
        )
        draft.updatedAt = new Date().toISOString()
        draft.updatedBy = actorId
      },
      strict: true,
    })
  }
}

/** Projects one stored Page, or null when no record exists for the id. */
export function getPageProjection(pageId: PageId): PageProjection | null {
  const page = findPage(pageId)
  return page ? projectPage(page) : null
}

/** Lists all five Pages with the caller's effective access and administered settings. */
export function listPagesForActor(actor: UserEntity): PageSummaryProjection[] {
  const accessOf = pageAccessOf(actor)
  return PAGE_IDS.map((id) => {
    const access = accessOf(id)
    const stored = findPage(id)
    return {
      id,
      access,
      settings: access.administer && stored ? projectPage(stored) : null,
    }
  })
}

function isPageAccessMode(value: unknown): value is PageAccessMode {
  return value === "public" || value === "private"
}

function isPageSubjectType(value: unknown): value is PageSubjectType {
  return value === "user" || value === "role"
}

function isPagePermissionLevel(value: unknown): value is PagePermissionLevel {
  return value === "view" || value === "edit"
}

function subjectKey(type: PageSubjectType, id: string): string {
  return `${type}:${id}`
}

/**
 * Validates one submitted subject reference against the stored Page's existing
 * entries (the round-trip exception: an Administrator subject or an inactive
 * Role that already exists on the stored Page may be carried back unchanged).
 */
function validateSubjectEntry(
  raw: unknown,
  storedKeys: ReadonlySet<string>
):
  | { ok: true; subject: PageSubjectRef }
  | { ok: false; message: string } {
  if (typeof raw !== "object" || raw === null) {
    return { ok: false, message: "A subject must be an object." }
  }
  const entry = raw as Record<string, unknown>
  if (!isPageSubjectType(entry.type)) {
    return { ok: false, message: "A subject type must be user or role." }
  }
  if (typeof entry.id !== "string" || entry.id === "") {
    return { ok: false, message: "A subject id must be a non-empty string." }
  }
  const subject: PageSubjectRef = { type: entry.type, id: entry.id }

  if (subject.type === "user") {
    const user = users.findFirst((query) => query.where({ id: subject.id }))
    if (!user) {
      return { ok: false, message: `Unknown user subject ${subject.id}.` }
    }
    if (userRoleIds(user).includes(ADMIN_ROLE_ID)) {
      if (!storedKeys.has(subjectKey(subject.type, subject.id))) {
        return { ok: false, message: "Administrators cannot be Page subjects." }
      }
    }
    return { ok: true, subject }
  }

  const role = roles.findFirst((query) => query.where({ id: subject.id }))
  if (!role) {
    return { ok: false, message: `Unknown role subject ${subject.id}.` }
  }
  if (role.id === ADMIN_ROLE_ID) {
    if (!storedKeys.has(subjectKey(subject.type, subject.id))) {
      return {
        ok: false,
        message: "The Administrator Role cannot be a Page subject.",
      }
    }
  } else if (role.status !== "active") {
    if (!storedKeys.has(subjectKey(subject.type, subject.id))) {
      return { ok: false, message: "An inactive Role cannot be newly added." }
    }
  }
  return { ok: true, subject }
}

/**
 * Validates a full Page settings replacement and, when valid, writes it in one
 * atomic `pages.update`. A failed validation never mutates the stored record.
 */
export async function replacePageSettings(
  actor: UserEntity,
  pageId: PageId,
  raw: unknown
): Promise<ReplacePageResult> {
  const stored = findPage(pageId)
  if (!stored) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Page not found.",
    }
  }

  const invalid = (message: string): ReplacePageResult => ({
    ok: false,
    status: 422,
    code: "invalid_page_settings",
    message,
  })

  if (typeof raw !== "object" || raw === null) {
    return invalid("A JSON body is required.")
  }
  const body = raw as Record<string, unknown>
  if (!isPageAccessMode(body.accessMode)) {
    return invalid("accessMode must be public or private.")
  }
  if (!Array.isArray(body.admins)) {
    return invalid("admins must be an array.")
  }
  if (!Array.isArray(body.permissions)) {
    return invalid("permissions must be an array.")
  }
  if (body.admins.length === 0) {
    return {
      ok: false,
      status: 409,
      code: "last_page_admin",
      message: `The ${pageId} page must have at least one Page admin.`,
    }
  }

  const storedAdminKeys = new Set(
    stored.admins.map((admin) => subjectKey(admin.type, admin.id))
  )
  const storedPermissionKeys = new Set(
    stored.permissions.map((permission) =>
      subjectKey(permission.type, permission.id)
    )
  )

  const adminKeys = new Set<string>()
  const admins: PageSubjectRef[] = []
  for (const entry of body.admins as unknown[]) {
    const result = validateSubjectEntry(entry, storedAdminKeys)
    if (!result.ok) return invalid(result.message)
    const key = subjectKey(result.subject.type, result.subject.id)
    if (adminKeys.has(key)) {
      return invalid("A subject cannot appear twice in the admins list.")
    }
    adminKeys.add(key)
    admins.push(result.subject)
  }

  const permissionKeys = new Set<string>()
  const permissions: PagePermissionRef[] = []
  for (const entry of body.permissions as unknown[]) {
    if (typeof entry !== "object" || entry === null) {
      return invalid("A permission must be an object.")
    }
    const permissionEntry = entry as Record<string, unknown>
    if (!isPagePermissionLevel(permissionEntry.level)) {
      return invalid("A permission level must be view or edit.")
    }
    const result = validateSubjectEntry(entry, storedPermissionKeys)
    if (!result.ok) return invalid(result.message)
    const key = subjectKey(result.subject.type, result.subject.id)
    if (permissionKeys.has(key)) {
      return invalid("A subject cannot appear twice in the permissions list.")
    }
    if (adminKeys.has(key)) {
      return invalid("A Page admin cannot also be a permission holder.")
    }
    permissionKeys.add(key)
    permissions.push({
      ...result.subject,
      level: permissionEntry.level,
    })
  }

  const now = new Date().toISOString()
  const updated = await pages.update(stored, {
    data(draft) {
      draft.accessMode = body.accessMode as PageAccessMode
      draft.admins = admins
      draft.permissions = permissions
      draft.updatedAt = now
      draft.updatedBy = actor.id
    },
    strict: true,
  })

  return { ok: true, page: projectPage(updated) }
}
