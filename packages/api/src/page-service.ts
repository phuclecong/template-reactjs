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
  pageSubjectKey,
  type EffectivePageAccess,
  type PageAccessMode,
  type PageId,
  type PagePermissionLevel,
  type PagePermissionRef,
  type PageSubjectRef,
  type PageSubjectType,
} from "./page-access"
import {
  isPageSlug,
  isReservedSlug,
  PAGE_DESCRIPTION_MAX,
  PAGE_ICON_NAMES,
  PAGE_ORDER_MAX,
  PAGE_ORDER_MIN,
  PAGE_SECTIONS,
  PAGE_TITLE_MAX,
  type LocalizedDescription,
  type LocalizedText,
  type PageIconName,
  type PageSection,
  type PageStatus,
} from "./page-definition"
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

/** The Page-definition fields every projection carries, flat (ADR-0028). */
export interface PageDefinitionProjection {
  id: PageId
  system: boolean
  status: PageStatus
  title: LocalizedText
  description: LocalizedDescription | null
  icon: PageIconName
  section: PageSection | null
  order: number
  isHome: boolean
}

export interface PageProjection extends PageDefinitionProjection {
  accessMode: PageAccessMode
  admins: PageSubjectProjection[]
  permissions: PagePermissionProjection[]
  subjectOptions: PageSubjectOptionsProjection
  createdAt: string
  updatedAt: string
  createdBy: string | null
  updatedBy: string | null
}

export interface PageSummaryProjection extends PageDefinitionProjection {
  access: EffectivePageAccess
  settings: PageProjection | null
}

/** The shared result of creating, updating, or replacing a Page definition. */
export type PageMutationResult =
  | { ok: true; page: PageProjection }
  | { ok: false; status: number; code: string; message: string }

export type DeletePageResult =
  | { ok: true }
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

/** The flat Page-definition fields shared by `Page` and `PageSummary`. */
function projectDefinition(page: PageEntity): PageDefinitionProjection {
  return {
    id: page.id,
    system: page.system,
    status: page.status,
    title: page.title,
    description: page.description,
    icon: page.icon,
    section: page.section,
    order: page.order,
    isHome: page.isHome,
  }
}

export function projectPage(page: PageEntity): PageProjection {
  return {
    ...projectDefinition(page),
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

/** True when a Page definition (Draft or Published) exists for the slug. */
export function pageDefinitionExists(pageId: PageId): boolean {
  return findPage(pageId) !== undefined
}

/** Projects one stored Page, or null when no record exists for the id. */
export function getPageProjection(pageId: PageId): PageProjection | null {
  const page = findPage(pageId)
  return page ? projectPage(page) : null
}

/**
 * Lists the open Page set for navigation and the Pages table (ADR-0028).
 * Every authenticated caller receives every Published Page — navigation later
 * filters by `access.view` — plus the Draft Pages they administer. Full settings
 * are included only where the caller administers the Page. The order is the
 * database's: `order`, ties broken by slug.
 */
export function listPagesForActor(actor: UserEntity): PageSummaryProjection[] {
  const accessOf = pageAccessOf(actor)
  return pages
    .all()
    .flatMap((stored) => {
      const access = accessOf(stored.id)
      if (stored.status !== "published" && !access.administer) return []
      return [
        {
          ...projectDefinition(stored),
          access,
          settings: access.administer ? projectPage(stored) : null,
        },
      ]
    })
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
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

/**
 * Validates one submitted subject reference against the stored Page's existing
 * entries (the round-trip exception: an Administrator subject or an inactive
 * Role that already exists on the stored Page may be carried back unchanged).
 */
function validateSubjectEntry(
  raw: unknown,
  storedKeys: ReadonlySet<string>,
  options: { allowAdministratorRole?: boolean } = {}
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
      if (!storedKeys.has(pageSubjectKey(subject.type, subject.id))) {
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
    if (
      !options.allowAdministratorRole &&
      !storedKeys.has(pageSubjectKey(subject.type, subject.id))
    ) {
      return {
        ok: false,
        message: "The Administrator Role cannot be a Page subject.",
      }
    }
  } else if (role.status !== "active") {
    if (!storedKeys.has(pageSubjectKey(subject.type, subject.id))) {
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
): Promise<PageMutationResult> {
  const stored = findPage(pageId)
  if (!stored) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Page not found.",
    }
  }

  const invalid = (message: string): PageMutationResult => ({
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
    stored.admins.map((admin) => pageSubjectKey(admin.type, admin.id))
  )
  const storedPermissionKeys = new Set(
    stored.permissions.map((permission) =>
      pageSubjectKey(permission.type, permission.id)
    )
  )

  // The Administrator Role is locked onto every Page. Inject it first so a
  // Settings replacement can never remove the owner; a submitted duplicate is
  // tolerated rather than rejected.
  const injectedAdminKey = pageSubjectKey("role", ADMIN_ROLE_ID)
  const adminKeys = new Set<string>([injectedAdminKey])
  const admins: PageSubjectRef[] = [{ type: "role", id: ADMIN_ROLE_ID }]
  for (const entry of body.admins as unknown[]) {
    const result = validateSubjectEntry(entry, storedAdminKeys, {
      allowAdministratorRole: true,
    })
    if (!result.ok) return invalid(result.message)
    const key = pageSubjectKey(result.subject.type, result.subject.id)
    if (key === injectedAdminKey) continue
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
    const key = pageSubjectKey(result.subject.type, result.subject.id)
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

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

type Normalized<T> = { ok: true; value: T } | { ok: false; message: string }

/** Trims and bounds a required English title plus an optional Vietnamese one. */
function normalizeTitle(raw: unknown): Normalized<LocalizedText> {
  if (!isJsonObject(raw)) {
    return { ok: false, message: "title must be an object." }
  }
  if (typeof raw.en !== "string") {
    return { ok: false, message: "title.en is required." }
  }
  const en = raw.en.trim()
  if (en.length < 1 || en.length > PAGE_TITLE_MAX) {
    return {
      ok: false,
      message: `title.en must be 1-${PAGE_TITLE_MAX} characters after trimming.`,
    }
  }
  const title: LocalizedText = { en }
  if (raw.vi !== undefined && raw.vi !== null) {
    if (typeof raw.vi !== "string") {
      return { ok: false, message: "title.vi must be a string." }
    }
    const vi = raw.vi.trim()
    if (vi.length > PAGE_TITLE_MAX) {
      return {
        ok: false,
        message: `title.vi must be at most ${PAGE_TITLE_MAX} characters.`,
      }
    }
    if (vi !== "") title.vi = vi
  }
  return { ok: true, value: title }
}

/**
 * Normalizes an optional localized description: absent and empty locales are
 * dropped, and a description with no locale becomes null.
 */
function normalizeDescription(
  raw: unknown
): Normalized<LocalizedDescription | null> {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  if (!isJsonObject(raw)) {
    return { ok: false, message: "description must be an object or null." }
  }
  const description: LocalizedDescription = {}
  for (const locale of ["en", "vi"] as const) {
    const value = raw[locale]
    if (value === undefined || value === null) continue
    if (typeof value !== "string") {
      return { ok: false, message: "A description locale must be a string." }
    }
    const trimmed = value.trim()
    if (trimmed.length > PAGE_DESCRIPTION_MAX) {
      return {
        ok: false,
        message: `description.${locale} must be at most ${PAGE_DESCRIPTION_MAX} characters.`,
      }
    }
    if (trimmed !== "") description[locale] = trimmed
  }
  return {
    ok: true,
    value: Object.keys(description).length > 0 ? description : null,
  }
}

/**
 * Validates a `POST /pages` body and, when valid, creates a Draft Custom Page
 * (ADR-0028). The slug is the immutable id; `status`, `system`, and `isHome` are
 * server-owned. The Administrator Role is always stored first as a locked Page
 * admin: a submitted duplicate is deduplicated, and it may not be a permission.
 * Validation runs in a fixed order, and a failed request never writes.
 */
export async function createPage(
  actor: UserEntity,
  raw: unknown
): Promise<PageMutationResult> {
  const invalid = (message: string): PageMutationResult => ({
    ok: false,
    status: 422,
    code: "invalid_page",
    message,
  })

  if (!isJsonObject(raw)) return invalid("A JSON object body is required.")
  const body = raw

  // Slug: shape, then reservation, then uniqueness.
  if (typeof body.slug !== "string" || !isPageSlug(body.slug)) {
    return invalid("slug must be lowercase kebab-case.")
  }
  if (isReservedSlug(body.slug)) return invalid("slug is reserved.")
  if (findPage(body.slug)) {
    return {
      ok: false,
      status: 409,
      code: "duplicate_slug",
      message: "A Page with this slug already exists.",
    }
  }
  const slug = body.slug

  const title = normalizeTitle(body.title)
  if (!title.ok) return invalid(title.message)

  const description = normalizeDescription(body.description)
  if (!description.ok) return invalid(description.message)

  if (
    typeof body.icon !== "string" ||
    !(PAGE_ICON_NAMES as readonly string[]).includes(body.icon)
  ) {
    return invalid("icon must be one of the allowlisted icon names.")
  }
  const icon = body.icon as PageIconName

  const section = body.section
  if (
    section !== null &&
    !(
      typeof section === "string" &&
      (PAGE_SECTIONS as readonly string[]).includes(section)
    )
  ) {
    return invalid("section must be manage, preferences, or null.")
  }
  const normalizedSection = section as PageSection | null

  const order = body.order
  if (
    typeof order !== "number" ||
    !Number.isInteger(order) ||
    order < PAGE_ORDER_MIN ||
    order > PAGE_ORDER_MAX
  ) {
    return invalid(
      `order must be an integer between ${PAGE_ORDER_MIN} and ${PAGE_ORDER_MAX}.`
    )
  }

  if (!isPageAccessMode(body.accessMode)) {
    return invalid("accessMode must be public or private.")
  }
  const accessMode = body.accessMode

  if (!Array.isArray(body.admins)) return invalid("admins must be an array.")
  if (!Array.isArray(body.permissions)) {
    return invalid("permissions must be an array.")
  }

  // The Administrator Role is a locked Page admin on every Page, so it is
  // injected first and may not be omitted from storage even when the submitted
  // admins list is empty.
  const injectedAdminKey = pageSubjectKey("role", ADMIN_ROLE_ID)
  const adminKeys = new Set<string>([injectedAdminKey])
  const admins: PageSubjectRef[] = [{ type: "role", id: ADMIN_ROLE_ID }]
  const noStoredKeys = new Set<string>()
  for (const entry of body.admins as unknown[]) {
    const result = validateSubjectEntry(entry, noStoredKeys, {
      allowAdministratorRole: true,
    })
    if (!result.ok) return invalid(result.message)
    const key = pageSubjectKey(result.subject.type, result.subject.id)
    // Submitting the injected Administrator Role is tolerated, not duplicated.
    if (key === injectedAdminKey) continue
    if (adminKeys.has(key)) {
      return invalid("A subject cannot appear twice in the admins list.")
    }
    adminKeys.add(key)
    admins.push(result.subject)
  }

  const permissionKeys = new Set<string>()
  const permissions: PagePermissionRef[] = []
  for (const entry of body.permissions as unknown[]) {
    if (!isJsonObject(entry)) {
      return invalid("A permission must be an object.")
    }
    if (!isPagePermissionLevel(entry.level)) {
      return invalid("A permission level must be view or edit.")
    }
    const result = validateSubjectEntry(entry, noStoredKeys)
    if (!result.ok) return invalid(result.message)
    const key = pageSubjectKey(result.subject.type, result.subject.id)
    if (permissionKeys.has(key)) {
      return invalid("A subject cannot appear twice in the permissions list.")
    }
    if (adminKeys.has(key)) {
      return invalid("A Page admin cannot also be a permission holder.")
    }
    permissionKeys.add(key)
    permissions.push({ ...result.subject, level: entry.level })
  }

  const now = new Date().toISOString()
  const created = await pages.create({
    id: slug,
    system: false,
    status: "draft",
    title: title.value,
    description: description.value,
    icon,
    section: normalizedSection,
    order,
    isHome: false,
    accessMode,
    admins,
    permissions,
    createdAt: now,
    updatedAt: now,
    createdBy: actor.id,
    updatedBy: actor.id,
  })

  return { ok: true, page: projectPage(created) }
}

/**
 * Validates and applies a `PATCH /pages/{id}` partial update (ADR-0028).
 *
 * Metadata and lifecycle are the only mutable parts here: access settings stay
 * on `PUT`, and the slug and category are immutable (a same-value round-trip is
 * tolerated). Calling this function assumes the handler already authenticated
 * the actor and checked that it administers the Page; `isHome` is tightened to
 * Administrators only. Every rejection happens before any write, and a valid
 * patch is applied in a single `pages.update`, so a failed request never
 * mutates the stored record. Setting a new Home Page unsets the previous one
 * first, so exactly one Page is home.
 */
export async function updatePage(
  actor: UserEntity,
  pageId: PageId,
  raw: unknown
): Promise<PageMutationResult> {
  const stored = findPage(pageId)
  if (!stored) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Page not found.",
    }
  }

  const invalid = (message: string): PageMutationResult => ({
    ok: false,
    status: 422,
    code: "invalid_page_update",
    message,
  })

  if (!isJsonObject(raw)) return invalid("A JSON object body is required.")
  const body = raw

  // Access settings are replaced atomically through PUT, never partially here.
  for (const field of ["accessMode", "admins", "permissions"] as const) {
    if (field in body) {
      return invalid(`${field} cannot be changed through PATCH; use PUT.`)
    }
  }

  // Identity and category are immutable after creation. A client that sends
  // the current value back unchanged is tolerated.
  if ("slug" in body && body.slug !== stored.id) {
    return invalid("slug is immutable.")
  }
  if ("system" in body && body.system !== stored.system) {
    return invalid("system is immutable.")
  }

  let title: LocalizedText | undefined
  if (body.title !== undefined) {
    const normalized = normalizeTitle(body.title)
    if (!normalized.ok) return invalid(normalized.message)
    title = normalized.value
  }

  let description: LocalizedDescription | null | undefined
  if (body.description !== undefined) {
    const normalized = normalizeDescription(body.description)
    if (!normalized.ok) return invalid(normalized.message)
    description = normalized.value
  }

  let icon: PageIconName | undefined
  if (body.icon !== undefined) {
    if (
      typeof body.icon !== "string" ||
      !(PAGE_ICON_NAMES as readonly string[]).includes(body.icon)
    ) {
      return invalid("icon must be one of the allowlisted icon names.")
    }
    icon = body.icon as PageIconName
  }

  let section: PageSection | null | undefined
  if (body.section !== undefined) {
    if (
      body.section !== null &&
      !(
        typeof body.section === "string" &&
        (PAGE_SECTIONS as readonly string[]).includes(body.section)
      )
    ) {
      return invalid("section must be manage, preferences, or null.")
    }
    section = body.section as PageSection | null
  }

  let order: number | undefined
  if (body.order !== undefined) {
    const value = body.order
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < PAGE_ORDER_MIN ||
      value > PAGE_ORDER_MAX
    ) {
      return invalid(
        `order must be an integer between ${PAGE_ORDER_MIN} and ${PAGE_ORDER_MAX}.`
      )
    }
    order = value
  }

  let status: PageStatus | undefined
  if (body.status !== undefined) {
    if (body.status !== "draft" && body.status !== "published") {
      return invalid("status must be draft or published.")
    }
    status = body.status
  }

  let isHome: boolean | undefined
  if (body.isHome !== undefined) {
    if (typeof body.isHome !== "boolean") {
      return invalid("isHome must be a boolean.")
    }
    isHome = body.isHome
  }

  // Changing Home is always an Administrator act, even to the current value.
  if (isHome !== undefined && !isActorAdministrator(actor)) {
    return {
      ok: false,
      status: 403,
      code: "forbidden",
      message: "Only an Administrator can change the Home Page.",
    }
  }

  const nextStatus = status ?? stored.status

  if (status === "draft") {
    if (stored.system) {
      return {
        ok: false,
        status: 409,
        code: "system_page",
        message: "System Pages are always published and cannot be unpublished.",
      }
    }
    if (stored.isHome) {
      return {
        ok: false,
        status: 409,
        code: "home_page",
        message:
          "The current Home Page cannot be unpublished; make another Page home first.",
      }
    }
  }

  if (isHome === false && stored.isHome) {
    return {
      ok: false,
      status: 409,
      code: "home_page",
      message:
        "The current Home Page cannot be cleared; make another Page home first.",
    }
  }
  if (isHome === true && nextStatus !== "published") {
    return {
      ok: false,
      status: 409,
      code: "page_not_published",
      message: "A Page must be published before it can be the Home Page.",
    }
  }

  const now = new Date().toISOString()

  // Setting a new home unsets the previous one in the same request, so
  // exactly one Page is ever home.
  if (isHome === true) {
    for (const other of pages.all()) {
      if (other.id === stored.id || !other.isHome) continue
      await pages.update(other, {
        data(draft) {
          draft.isHome = false
          draft.updatedAt = now
          draft.updatedBy = actor.id
        },
        strict: true,
      })
    }
  }

  const updated = await pages.update(stored, {
    data(draft) {
      if (title !== undefined) draft.title = title
      if (description !== undefined) draft.description = description
      if (icon !== undefined) draft.icon = icon
      if (section !== undefined) draft.section = section
      if (order !== undefined) draft.order = order
      if (status !== undefined) draft.status = status
      if (isHome !== undefined) draft.isHome = isHome
      draft.updatedAt = now
      draft.updatedBy = actor.id
    },
    strict: true,
  })

  return { ok: true, page: projectPage(updated) }
}

/**
 * Hard-deletes a Custom Page (ADR-0028). Deletion is an Administrator act even
 * when a caller is a Page admin, so a delegated Page admin can never remove the
 * Page they administer. System Pages are protected, and the current Home Page
 * cannot be deleted until another Page is made home. The Page definition is the
 * source of truth for endpoint claims, so removing it makes its claims grant
 * nothing: every endpoint guarded by them fails closed.
 */
export async function deletePage(
  actor: UserEntity,
  pageId: PageId
): Promise<DeletePageResult> {
  const stored = findPage(pageId)
  if (!stored) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: "Page not found.",
    }
  }

  if (!isActorAdministrator(actor)) {
    return {
      ok: false,
      status: 403,
      code: "forbidden",
      message: "Only an Administrator can delete a Page.",
    }
  }

  if (stored.system) {
    return {
      ok: false,
      status: 409,
      code: "system_page",
      message: "System Pages cannot be deleted.",
    }
  }

  if (stored.isHome) {
    return {
      ok: false,
      status: 409,
      code: "home_page",
      message:
        "The current Home Page cannot be deleted; make another Page home first.",
    }
  }

  pages.delete(stored)
  return { ok: true }
}
