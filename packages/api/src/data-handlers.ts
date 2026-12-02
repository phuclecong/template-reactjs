import { http, HttpResponse, type JsonBodyType } from "msw"
import {
  dateTimeSchema,
  dueDateWriteSchema,
  roles,
  taskImportRequestSchema,
  tasks,
  userRoleIds,
  users,
  type RoleEntity,
  type RoleStatus,
  type TaskEntity,
  type TaskImportPlanEntry,
  type TaskImportResultEntry,
  type TaskImportRow,
  type TaskPriority,
  type TaskStatus,
  type UserEntity,
} from "./collections"
import {
  compareDueDates,
  dueDateInstant,
  normalizeDueDateInstant,
  normalizeStoredDueDate,
} from "./dates"
import { summarizeTasks } from "./dashboard"
import { publishTaskLiveEvent } from "./live-events"
import {
  endpointAllows,
  requireEndpoint,
} from "./page-endpoint-access"
import {
  createPage,
  deletePage,
  getPageProjection,
  listPagesForActor,
  pageAccessOf,
  removeSubjectFromAllPages,
  replacePageSettings,
  solePageAdminPages,
  updatePage,
} from "./page-service"
import { isPageSlug, type PageId } from "./page-definition"
import {
  ADMIN_ROLE_ID,
  holdsRole,
  isAdministratorRoles,
  isSystemRole,
} from "./policy"
import {
  TASK_CSV_COLUMNS,
  TASK_IMPORT_MAX_BYTES,
  TASK_IMPORT_MAX_ROWS,
} from "./schemas"
import {
  getUserByAccessToken,
  googleLogin,
  loginUser,
  refreshAccessToken,
  registerUser,
  requestPasswordReset,
  resetPassword,
  toPublicUser,
  type ServiceResult,
} from "./service"

// Stateful, hand-written handlers. Kept free of `node:fs`, `fromOpenApi`, and
// top-level `await` so this module can be bundled into the browser MSW worker;
// `handlers.ts` composes these with the spec-generated fallback for Node.

type JsonBody = Record<string, unknown>

async function readJson(request: Request): Promise<JsonBody | null> {
  try {
    const value: unknown = await request.json()
    return typeof value === "object" && value !== null
      ? (value as JsonBody)
      : null
  } catch {
    return null
  }
}

function ok(body: unknown, status = 200): Response {
  return HttpResponse.json(body as JsonBodyType, { status })
}

function fail(code: string, message: string, status: number): Response {
  return HttpResponse.json({ code, message }, { status })
}

function respond(result: ServiceResult): Response {
  return ok(result.body, result.status)
}

function getAuthUser(request: Request): UserEntity | null {
  const header = request.headers.get("authorization")
  const token = header?.startsWith("Bearer ")
    ? header.slice("Bearer ".length)
    : null
  return getUserByAccessToken(token)
}

function pathParam(
  value: string | readonly string[] | undefined
): string | undefined {
  if (typeof value === "string") return value
  return value?.[0]
}

/** The request path the endpoint-claims resolver matches against. */
function requestPath(request: Request): string {
  return new URL(request.url).pathname
}

function isStatus(value: unknown): value is TaskStatus {
  return (
    value === "todo" ||
    value === "in-progress" ||
    value === "done" ||
    value === "blocked"
  )
}

function isPriority(value: unknown): value is TaskPriority {
  return value === "low" || value === "medium" || value === "high"
}

const sortableTaskFields = ["title", "status", "priority", "dueDate"] as const
type SortableTaskField = (typeof sortableTaskFields)[number]

function isSortableTaskField(value: string | null): value is SortableTaskField {
  return (
    value !== null && (sortableTaskFields as readonly string[]).includes(value)
  )
}

function compareTaskValues(
  a: TaskEntity,
  b: TaskEntity,
  field: SortableTaskField
): number {
  if (field === "dueDate") return compareDueDates(a.dueDate, b.dueDate)
  const av = a[field]
  const bv = b[field]
  if (av == null && bv == null) return 0
  if (av == null) return 1
  if (bv == null) return -1
  return String(av).localeCompare(String(bv))
}

/** Normalizes legacy date-only Due dates before returning a Task. */
function toPublicTask(task: TaskEntity): TaskEntity {
  return {
    ...task,
    dueDate: normalizeStoredDueDate(task.dueDate),
    // The contract requires the audit fields; stored rows may predate them.
    createdBy: task.createdBy ?? null,
    updatedBy: task.updatedBy ?? null,
  }
}

/** Projects a Role with the nullable Audit defaults the contract requires. */
function toPublicRole(role: RoleEntity): RoleEntity {
  return {
    ...role,
    createdBy: role.createdBy ?? null,
    updatedBy: role.updatedBy ?? null,
  }
}

const sortableUserFields = ["name", "email", "createdAt"] as const
type SortableUserField = (typeof sortableUserFields)[number]

function isSortableUserField(value: string | null): value is SortableUserField {
  return (
    value !== null && (sortableUserFields as readonly string[]).includes(value)
  )
}

function compareUserValues(
  a: UserEntity,
  b: UserEntity,
  field: SortableUserField
): number {
  const av = a[field]
  const bv = b[field]
  if (av == null && bv == null) return 0
  if (av == null) return 1
  if (bv == null) return -1
  return String(av).localeCompare(String(bv))
}

/** Lists users with simple-rest compatible `_start`/`_end`/`_sort`/`_order`/`q`/`roleId`. */
function listUsers(request: Request): Response {
  const actor = getAuthUser(request)
  if (!actor) {
    return fail("unauthorized", "Authentication required.", 401)
  }
  // The User catalogue backs the Users Page and the Tasks Page's assignee
  // display/picker, so the System Users view or a matching Custom Page claim is
  // enough (auxiliary read). The Tasks manifest owns the claim for GET
  // /api/users, so there is no separate static Tasks arm.
  const access = pageAccessOf(actor)
  const claimAllows = endpointAllows(
    actor,
    { method: "GET", path: requestPath(request) },
    "view"
  )
  if (!access("users").view && !claimAllows) {
    return fail("forbidden", "You do not have access to this Page.", 403)
  }

  const url = new URL(request.url)
  const q = url.searchParams.get("q")?.trim().toLowerCase()
  const roleId = url.searchParams.get("roleId")
  const start = Number(url.searchParams.get("_start") ?? 0)
  const endParam = url.searchParams.get("_end")
  const end = endParam ? Number(endParam) : undefined
  const sortParam = url.searchParams.get("_sort")
  const descending = url.searchParams.get("_order") === "desc"
  const sortField: SortableUserField = isSortableUserField(sortParam)
    ? sortParam
    : "name"

  let items = users.all().slice()
  if (q) {
    items = items.filter(
      (user) =>
        user.name.toLowerCase().includes(q) ||
        user.email.toLowerCase().includes(q)
    )
  }
  if (roleId) {
    items = items.filter((user) => userRoleIds(user).includes(roleId))
  }

  items.sort((a, b) => {
    const result = compareUserValues(a, b, sortField)
    return descending ? -result : result
  })

  const total = items.length
  const page = end === undefined ? items : items.slice(start, end)
  return HttpResponse.json(page.map(toPublicUser) as JsonBodyType, {
    status: 200,
    headers: { "x-total-count": String(total) },
  })
}

/**
 * Parses a Due date filter bound. Only date-time instants are accepted; the
 * web app converts date-only URL bounds to local-day UTC instants before it
 * queries. Empty or missing bounds are ignored.
 */
function parseDueDateBound(raw: string | null): {
  valid: boolean
  value: number | null
} {
  if (raw === null || raw === "") return { valid: true, value: null }
  const parsed = dueDateWriteSchema.safeParse(raw)
  if (!parsed.success || parsed.data == null) {
    return { valid: false, value: null }
  }
  return { valid: true, value: Date.parse(parsed.data) }
}

type FilteredTasks = { items: TaskEntity[] } | { response: Response }

/**
 * Resolves the Task list's shared query once so the JSON list and the CSV
 * export cannot drift (ADR-0021). Runs the Tasks view guard, parses and
 * validates the list filters/sort, and returns the fully filtered, sorted
 * records. The two callers only differ in projection: the list slices and
 * returns JSON, while the export serializes every matching row to CSV.
 */
function resolveFilteredTasks(request: Request): FilteredTasks {
  // The Tasks manifest owns the read claims (ADR-0028); the resolver grants
  // only while the Tasks Page definition exists, so a deleted Page fails
  // closed. The list and export endpoints are both GET claims at view level.
  const guard = requireEndpoint(
    request,
    { method: "GET", path: requestPath(request) },
    "view"
  )
  if ("response" in guard) return { response: guard.response }

  const url = new URL(request.url)
  const q = url.searchParams.get("q")?.trim().toLowerCase()
  const statuses = url.searchParams
    .getAll("status")
    .filter((value) => value !== "")
  const priorities = url.searchParams
    .getAll("priority")
    .filter((value) => value !== "")
  const assigneeIds = url.searchParams
    .getAll("assigneeId")
    .filter((value) => value !== "")
  if (statuses.some((value) => !isStatus(value))) {
    return {
      response: fail(
        "invalid_request",
        "status must be one of: todo, in-progress, done, blocked.",
        400
      ),
    }
  }
  if (priorities.some((value) => !isPriority(value))) {
    return {
      response: fail(
        "invalid_request",
        "priority must be one of: low, medium, high.",
        400
      ),
    }
  }
  const userIds = new Set(users.all().map((user) => user.id))
  if (
    assigneeIds.some((value) => value !== "unassigned" && !userIds.has(value))
  ) {
    return {
      response: fail(
        "invalid_request",
        'assigneeId must be "unassigned" or an existing user id.',
        400
      ),
    }
  }
  const dueDateGte = parseDueDateBound(url.searchParams.get("dueDate_gte"))
  if (!dueDateGte.valid) {
    return {
      response: fail(
        "invalid_request",
        "dueDate_gte must be an ISO 8601 date-time.",
        400
      ),
    }
  }
  const dueDateLte = parseDueDateBound(url.searchParams.get("dueDate_lte"))
  if (!dueDateLte.valid) {
    return {
      response: fail(
        "invalid_request",
        "dueDate_lte must be an ISO 8601 date-time.",
        400
      ),
    }
  }
  const dueDateGteMs = dueDateGte.value
  const dueDateLteMs = dueDateLte.value
  const sortParam = url.searchParams.get("_sort")
  const descending = url.searchParams.get("_order") === "desc"
  const sortField: SortableTaskField = isSortableTaskField(sortParam)
    ? sortParam
    : "title"

  let items = tasks.all().slice()
  if (q) {
    items = items.filter((task) => task.title.toLowerCase().includes(q))
  }
  if (statuses.length > 0) {
    // OR within the field; other fields are ANDed below.
    items = items.filter((task) => statuses.includes(task.status))
  }
  if (priorities.length > 0) {
    // OR within the field; other fields are ANDed.
    items = items.filter(
      (task) => task.priority != null && priorities.includes(task.priority)
    )
  }
  if (assigneeIds.length > 0) {
    const includeUnassigned = assigneeIds.includes("unassigned")
    items = items.filter((task) =>
      task.assigneeId == null
        ? includeUnassigned
        : assigneeIds.includes(task.assigneeId)
    )
  }
  if (dueDateGteMs != null) {
    items = items.filter((task) => {
      const instant = dueDateInstant(task.dueDate)
      return instant != null && instant >= dueDateGteMs
    })
  }
  if (dueDateLteMs != null) {
    items = items.filter((task) => {
      const instant = dueDateInstant(task.dueDate)
      return instant != null && instant <= dueDateLteMs
    })
  }
  items.sort((a, b) => {
    const result = compareTaskValues(a, b, sortField)
    return descending ? -result : result
  })

  return { items }
}

/** Lists tasks with simple-rest compatible `_start`/`_end`/`_sort`/`_order`/`q`. */
function listTasks(request: Request): Response {
  const resolved = resolveFilteredTasks(request)
  if ("response" in resolved) return resolved.response

  const url = new URL(request.url)
  const start = Number(url.searchParams.get("_start") ?? 0)
  const endParam = url.searchParams.get("_end")
  const end = endParam ? Number(endParam) : undefined
  const total = resolved.items.length
  const page = end === undefined ? resolved.items : resolved.items.slice(start, end)
  return HttpResponse.json(page.map(toPublicTask) as JsonBodyType, {
    status: 200,
    headers: { "x-total-count": String(total) },
  })
}

/** Quotes one CSV cell minimally per RFC 4180 (comma, quote, CR, or LF). */
function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/** Exports every matching Task as a UTF-8 CSV attachment (ADR-0021). */
function exportTasks(request: Request): Response {
  const resolved = resolveFilteredTasks(request)
  if ("response" in resolved) return resolved.response

  const emailById = new Map(users.all().map((user) => [user.id, user.email]))
  const rows = resolved.items.map((task) =>
    [
      task.id,
      task.title,
      task.description ?? "",
      task.status,
      task.priority ?? "",
      task.assigneeId ? (emailById.get(task.assigneeId) ?? "") : "",
      normalizeStoredDueDate(task.dueDate) ?? "",
    ]
      .map(csvCell)
      .join(",")
  )
  const csv = [TASK_CSV_COLUMNS.join(","), ...rows].join("\r\n") + "\r\n"
  return new HttpResponse(csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="tasks.csv"',
    },
  })
}

/** Applies a partial update to several tasks; members may only touch their own. */
async function bulkUpdateTasks(request: Request): Promise<Response> {
  const guard = requireEndpoint(
    request,
    { method: "PATCH", path: requestPath(request) },
    "edit"
  )
  if ("response" in guard) return guard.response
  const actor = guard.actor

  const body = await readJson(request)
  if (!body) return fail("invalid_request", "A JSON body is required.", 400)

  const rawIds = body.ids
  const ids = Array.isArray(rawIds)
    ? rawIds.filter((id): id is string => typeof id === "string")
    : []
  if (ids.length === 0) {
    return fail("invalid_request", "A non-empty ids array is required.", 400)
  }

  const hasStatus = isStatus(body.status)
  const hasPriority = isPriority(body.priority) || body.priority === null
  const hasAssigneeId =
    typeof body.assigneeId === "string" || body.assigneeId === null
  const dueDate = dueDateWriteSchema.safeParse(body.dueDate)
  if (!dueDate.success) {
    return fail(
      "invalid_request",
      "dueDate must be an ISO 8601 date-time.",
      400
    )
  }
  const hasDueDate = body.dueDate !== undefined
  const normalizedDueDate = normalizeDueDateInstant(dueDate.data ?? null)

  if (!hasStatus && !hasPriority && !hasAssigneeId && !hasDueDate) {
    return fail(
      "invalid_request",
      "At least one of status, priority, assigneeId, or dueDate is required.",
      400
    )
  }

  let updated = 0
  const updatedIds: string[] = []
  const failed: Array<{ id: string; reason: string }> = []

  for (const id of ids) {
    const target = tasks.findFirst((query) => query.where({ id }))
    if (!target) {
      failed.push({ id, reason: "not_found" })
      continue
    }
    if (!isAdministrator(actor) && target.assigneeId !== actor.id) {
      failed.push({ id, reason: "forbidden" })
      continue
    }

    await tasks.update(target, {
      data(draft) {
        if (hasStatus) draft.status = body.status as TaskStatus
        if (hasPriority) draft.priority = body.priority as TaskPriority | null
        if (hasAssigneeId) draft.assigneeId = body.assigneeId as string | null
        if (hasDueDate) draft.dueDate = normalizedDueDate
        draft.updatedAt = new Date().toISOString()
      },
      strict: true,
    })
    updated += 1
    updatedIds.push(id)
  }

  publishTaskLiveEvent("updated", updatedIds)
  return ok({ updated, failed })
}

function isRoleStatus(value: unknown): value is RoleStatus {
  return value === "active" || value === "inactive"
}

const sortableRoleFields = [
  "title",
  "status",
  "createdAt",
  "updatedAt",
] as const
type SortableRoleField = (typeof sortableRoleFields)[number]

function isSortableRoleField(value: string | null): value is SortableRoleField {
  return (
    value !== null && (sortableRoleFields as readonly string[]).includes(value)
  )
}

function compareRoleValues(
  a: RoleEntity,
  b: RoleEntity,
  field: SortableRoleField
): number {
  if (field === "createdAt" || field === "updatedAt") {
    return Date.parse(a[field]) - Date.parse(b[field])
  }
  return a[field].localeCompare(b[field])
}

/**
 * Parses a Role date filter bound. Returns `null` when absent, `undefined` when
 * invalid, or the epoch milliseconds to compare against. Only ISO 8601
 * date-time instants are accepted.
 */
function parseRoleDateBound(raw: string | null): number | null | undefined {
  if (raw === null || raw === "") return null
  const parsed = dateTimeSchema.safeParse(raw)
  if (!parsed.success) return undefined
  return Date.parse(parsed.data)
}

/** Lists roles with simple-rest compatible `_start`/`_end`/`_sort`/`_order`. */
function listRoles(request: Request): Response {
  const actor = getAuthUser(request)
  if (!actor) {
    return fail("unauthorized", "Authentication required.", 401)
  }
  // The Role catalogue backs the Roles Page and the Users Page's Role filter
  // and editor, so Roles view, Users view, or a matching Custom Page claim is
  // enough (auxiliary read).
  const access = pageAccessOf(actor)
  const claimAllows = endpointAllows(
    actor,
    { method: "GET", path: requestPath(request) },
    "view"
  )
  if (!access("roles").view && !access("users").view && !claimAllows) {
    return fail("forbidden", "You do not have access to this Page.", 403)
  }

  const url = new URL(request.url)
  const titleLike = url.searchParams.get("title_like")?.toLowerCase()
  const descriptionLike = url.searchParams
    .get("description_like")
    ?.toLowerCase()
  const statuses = url.searchParams
    .getAll("status")
    .filter((value) => value !== "")
  if (statuses.some((value) => !isRoleStatus(value))) {
    return fail(
      "invalid_request",
      "status must be one of: active, inactive.",
      400
    )
  }
  const createdAtGte = parseRoleDateBound(url.searchParams.get("createdAt_gte"))
  if (createdAtGte === undefined) {
    return fail(
      "invalid_request",
      "createdAt_gte must be an ISO 8601 date-time.",
      400
    )
  }
  const createdAtLte = parseRoleDateBound(url.searchParams.get("createdAt_lte"))
  if (createdAtLte === undefined) {
    return fail(
      "invalid_request",
      "createdAt_lte must be an ISO 8601 date-time.",
      400
    )
  }
  const updatedAtGte = parseRoleDateBound(url.searchParams.get("updatedAt_gte"))
  if (updatedAtGte === undefined) {
    return fail(
      "invalid_request",
      "updatedAt_gte must be an ISO 8601 date-time.",
      400
    )
  }
  const updatedAtLte = parseRoleDateBound(url.searchParams.get("updatedAt_lte"))
  if (updatedAtLte === undefined) {
    return fail(
      "invalid_request",
      "updatedAt_lte must be an ISO 8601 date-time.",
      400
    )
  }
  const start = Number(url.searchParams.get("_start") ?? 0)
  const endParam = url.searchParams.get("_end")
  const end = endParam ? Number(endParam) : undefined
  const sortParam = url.searchParams.get("_sort")
  const descending = url.searchParams.get("_order") === "desc"
  const sortField: SortableRoleField = isSortableRoleField(sortParam)
    ? sortParam
    : "title"

  let items = roles.all().slice()
  if (titleLike) {
    items = items.filter((role) => role.title.toLowerCase().includes(titleLike))
  }
  if (descriptionLike) {
    items = items.filter(
      (role) =>
        role.description != null &&
        role.description.toLowerCase().includes(descriptionLike)
    )
  }
  if (statuses.length > 0) {
    // OR within the field; other fields are ANDed below.
    items = items.filter((role) => statuses.includes(role.status))
  }
  if (createdAtGte != null) {
    items = items.filter((role) => Date.parse(role.createdAt) >= createdAtGte)
  }
  if (createdAtLte != null) {
    items = items.filter((role) => Date.parse(role.createdAt) <= createdAtLte)
  }
  if (updatedAtGte != null) {
    items = items.filter((role) => Date.parse(role.updatedAt) >= updatedAtGte)
  }
  if (updatedAtLte != null) {
    items = items.filter((role) => Date.parse(role.updatedAt) <= updatedAtLte)
  }

  items.sort((a, b) => {
    const result = compareRoleValues(a, b, sortField)
    return descending ? -result : result
  })

  const total = items.length
  const page = end === undefined ? items : items.slice(start, end)
  return HttpResponse.json(page.map(toPublicRole) as JsonBodyType, {
    status: 200,
    headers: { "x-total-count": String(total) },
  })
}

/** Returns a Role by id, or 404. Reading a single Role requires Roles view. */
function getRole(request: Request, id: string | undefined): Response {
  const guard = requirePageLevel(request, "roles", "view")
  if ("response" in guard) return guard.response
  const role = id ? roles.findFirst((query) => query.where({ id })) : undefined
  if (!role) return fail("not_found", "Role not found.", 404)
  return ok(toPublicRole(role))
}

const ROLE_TITLE_MAX = 100
const ROLE_DESCRIPTION_MAX = 500

/** Administrator access is holding the Administrator System Role in the set. */
function isAdministrator(user: UserEntity): boolean {
  return isAdministratorRoles(userRoleIds(user))
}

function userHoldsRole(user: UserEntity, roleId: string): boolean {
  return userRoleIds(user).includes(roleId)
}

function isRoleReferenced(roleId: string): boolean {
  return users.all().some((user) => userHoldsRole(user, roleId))
}

type RoleSetValidation =
  | { ok: true; roleIds: string[] }
  | { ok: false; code: string; message: string; status: number }

/**
 * Validates a submitted whole-Role-set replacement against the target and the
 * stored Roles. Pure: it reads the collections but never writes. The checks
 * run in a fixed order so each rejection reports one stable code: malformed
 * shape, empty, duplicate, unknown, then a newly added inactive Role. A Role
 * the target already holds may stay even when inactive, so saving other
 * changes never forces dropping it.
 */
function validateRoleSetSubmission(
  raw: unknown,
  target: UserEntity
): RoleSetValidation {
  if (
    !Array.isArray(raw) ||
    !raw.every((id): id is string => typeof id === "string" && id !== "")
  ) {
    return {
      ok: false,
      code: "invalid_request",
      message: "roleIds must be an array of Role ids.",
      status: 400,
    }
  }
  if (raw.length === 0) {
    return {
      ok: false,
      code: "empty_roles",
      message: "A User must hold at least one Role.",
      status: 400,
    }
  }
  if (new Set(raw).size !== raw.length) {
    return {
      ok: false,
      code: "duplicate_roles",
      message: "Role ids must not contain duplicates.",
      status: 400,
    }
  }

  const heldRoleIds = new Set(userRoleIds(target))
  const rolesById = new Map(roles.all().map((role) => [role.id, role]))
  for (const roleId of raw) {
    const role = rolesById.get(roleId)
    if (!role) {
      return {
        ok: false,
        code: "unknown_role",
        message: `Role ${roleId} does not exist.`,
        status: 400,
      }
    }
    if (!heldRoleIds.has(roleId) && role.status !== "active") {
      return {
        ok: false,
        code: "inactive_role",
        message: "An inactive Role cannot be newly added to a User.",
        status: 400,
      }
    }
  }

  return { ok: true, roleIds: raw }
}

/**
 * True when writing `nextRoleIds` would remove the Administrator System Role
 * from the target while no other User holds it. Any such write is refused,
 * including an Administrator demoting themselves.
 */
function wouldRemoveLastAdministrator(
  target: UserEntity,
  nextRoleIds: readonly string[]
): boolean {
  if (!holdsRole(userRoleIds(target), ADMIN_ROLE_ID)) return false
  if (holdsRole(nextRoleIds, ADMIN_ROLE_ID)) return false
  return !users
    .all()
    .some(
      (user) =>
        user.id !== target.id && holdsRole(userRoleIds(user), ADMIN_ROLE_ID)
    )
}

/** Finds a Role whose trimmed title matches case-insensitively. */
function findRoleByTitle(
  title: string,
  excludeId?: string
): RoleEntity | undefined {
  const key = title.toLowerCase()
  return roles
    .all()
    .find(
      (role) => role.id !== excludeId && role.title.trim().toLowerCase() === key
    )
}

type Normalized<T> = { ok: true; value: T } | { ok: false }

function normalizeRoleTitle(raw: unknown): Normalized<string> {
  if (typeof raw !== "string") return { ok: false }
  const value = raw.trim()
  if (value.length < 1 || value.length > ROLE_TITLE_MAX) return { ok: false }
  return { ok: true, value }
}

/** Trims a description; a blank value becomes null. */
function normalizeRoleDescription(raw: unknown): Normalized<string | null> {
  if (raw === undefined || raw === null) return { ok: true, value: null }
  if (typeof raw !== "string") return { ok: false }
  const value = raw.trim()
  if (value.length > ROLE_DESCRIPTION_MAX) return { ok: false }
  return { ok: true, value: value === "" ? null : value }
}

/** True when the path param is shaped like a Page slug; existence is checked later. */
function isPageId(value: string | undefined): value is PageId {
  return isPageSlug(value)
}

type PageLevelGuard = { actor: UserEntity } | { response: Response }

/** Enforces one of the five Pages' view or edit level for the caller. */
function requirePageLevel(
  request: Request,
  pageId: PageId,
  level: "view" | "edit"
): PageLevelGuard {
  const actor = getAuthUser(request)
  if (!actor) {
    return { response: fail("unauthorized", "Authentication required.", 401) }
  }
  const access = pageAccessOf(actor)(pageId)
  const allowed = level === "view" ? access.view : access.edit
  if (!allowed) {
    return {
      response: fail("forbidden", "You do not have access to this Page.", 403),
    }
  }
  return { actor }
}

async function createRole(request: Request): Promise<Response> {
  const guard = requirePageLevel(request, "roles", "edit")
  if ("response" in guard) return guard.response

  const body = await readJson(request)
  if (!body) return fail("invalid_request", "A JSON body is required.", 400)

  const title = normalizeRoleTitle(body.title)
  if (!title.ok) {
    return fail(
      "invalid_request",
      "title is required and must be 1-100 characters after trimming.",
      400
    )
  }
  const description = normalizeRoleDescription(body.description)
  if (!description.ok) {
    return fail(
      "invalid_request",
      "description must be at most 500 characters after trimming.",
      400
    )
  }
  const status = body.status === undefined ? "active" : body.status
  if (!isRoleStatus(status)) {
    return fail(
      "invalid_request",
      "status must be one of: active, inactive.",
      400
    )
  }
  if (findRoleByTitle(title.value)) {
    return fail(
      "duplicate_title",
      "A role with this title already exists.",
      409
    )
  }

  const timestamp = new Date().toISOString()
  const role = await roles.create({
    id: `rol_${crypto.randomUUID()}`,
    title: title.value,
    description: description.value,
    status,
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  return ok(toPublicRole(role), 201)
}

async function updateRole(
  request: Request,
  id: string | undefined
): Promise<Response> {
  const guard = requirePageLevel(request, "roles", "edit")
  if ("response" in guard) return guard.response

  const target = id
    ? roles.findFirst((query) => query.where({ id }))
    : undefined
  if (!target) return fail("not_found", "Role not found.", 404)

  const body = await readJson(request)
  if (!body) return fail("invalid_request", "A JSON body is required.", 400)

  let title: string | undefined
  if (body.title !== undefined) {
    const normalized = normalizeRoleTitle(body.title)
    if (!normalized.ok) {
      return fail(
        "invalid_request",
        "title must be 1-100 characters after trimming.",
        400
      )
    }
    if (findRoleByTitle(normalized.value, target.id)) {
      return fail(
        "duplicate_title",
        "A role with this title already exists.",
        409
      )
    }
    title = normalized.value
  }

  let description: string | null | undefined
  if (body.description !== undefined) {
    const normalized = normalizeRoleDescription(body.description)
    if (!normalized.ok) {
      return fail(
        "invalid_request",
        "description must be at most 500 characters after trimming.",
        400
      )
    }
    description = normalized.value
  }

  let status: RoleStatus | undefined
  if (body.status !== undefined) {
    if (!isRoleStatus(body.status)) {
      return fail(
        "invalid_request",
        "status must be one of: active, inactive.",
        400
      )
    }
    if (body.status === "inactive" && isSystemRole(target.id)) {
      return fail("system_role", "System roles cannot be set to inactive.", 409)
    }
    status = body.status
  }

  const updated = await roles.update(target, {
    data(draft) {
      // `id` and `createdAt` are immutable; `updatedAt` is server-managed.
      if (title !== undefined) draft.title = title
      if (description !== undefined) draft.description = description
      if (status !== undefined) draft.status = status
      draft.updatedAt = new Date().toISOString()
    },
    strict: true,
  })
  return ok(toPublicRole(updated))
}

async function deleteRole(
  request: Request,
  id: string | undefined
): Promise<Response> {
  const guard = requirePageLevel(request, "roles", "edit")
  if ("response" in guard) return guard.response

  const target = id
    ? roles.findFirst((query) => query.where({ id }))
    : undefined
  if (!target) return fail("not_found", "Role not found.", 404)
  if (isSystemRole(target.id)) {
    return fail("system_role", "System roles cannot be deleted.", 409)
  }
  if (isRoleReferenced(target.id)) {
    return fail(
      "referenced",
      "This role is assigned to a user and cannot be deleted.",
      409
    )
  }
  const orphaned = solePageAdminPages("role", target.id)
  if (orphaned.length > 0) {
    return fail(
      "last_page_admin",
      `Cannot delete this Role: it is the sole Page admin of ${orphaned.join(", ")}.`,
      409
    )
  }
  await removeSubjectFromAllPages("role", target.id, guard.actor.id)
  roles.delete(target)
  return new HttpResponse(null, { status: 204 })
}

/** Parses a non-empty array of distinct role ids, or returns null. */
function parseRoleIds(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null
  if (!raw.every((id): id is string => typeof id === "string" && id !== "")) {
    return null
  }
  return [...new Set(raw)]
}

interface BulkFailure {
  id: string
  reason: "not_found" | "system_role" | "referenced" | "validation" | "page_admin"
}

async function bulkUpdateRoles(request: Request): Promise<Response> {
  const guard = requirePageLevel(request, "roles", "edit")
  if ("response" in guard) return guard.response

  const body = await readJson(request)
  if (!body) return fail("invalid_request", "A JSON body is required.", 400)

  const ids = parseRoleIds(body.ids)
  if (!ids) {
    return fail(
      "invalid_request",
      "A non-empty ids array of strings is required.",
      400
    )
  }
  if ("title" in body) {
    return fail("invalid_request", "title cannot be bulk edited.", 400)
  }

  const hasDescription = body.description !== undefined
  const hasStatus = body.status !== undefined
  if (!hasDescription && !hasStatus) {
    return fail(
      "invalid_request",
      "At least one of description or status is required.",
      400
    )
  }
  if (hasStatus && !isRoleStatus(body.status)) {
    return fail(
      "invalid_request",
      "status must be one of: active, inactive.",
      400
    )
  }

  let description: string | null = null
  let descriptionValid = true
  if (hasDescription) {
    if (body.description !== null && typeof body.description !== "string") {
      return fail(
        "invalid_request",
        "description must be a string or null.",
        400
      )
    }
    const normalized = normalizeRoleDescription(body.description)
    if (normalized.ok) {
      description = normalized.value
    } else {
      descriptionValid = false
    }
  }
  const status = hasStatus ? (body.status as RoleStatus) : undefined

  let updated = 0
  const failed: BulkFailure[] = []
  for (const id of ids) {
    const target = roles.findFirst((query) => query.where({ id }))
    if (!target) {
      failed.push({ id, reason: "not_found" })
      continue
    }
    if (!descriptionValid) {
      failed.push({ id, reason: "validation" })
      continue
    }
    if (status === "inactive" && isSystemRole(id)) {
      failed.push({ id, reason: "system_role" })
      continue
    }
    await roles.update(target, {
      data(draft) {
        if (hasDescription) draft.description = description
        if (status !== undefined) draft.status = status
        draft.updatedAt = new Date().toISOString()
      },
      strict: true,
    })
    updated += 1
  }

  return ok({ updated, failed })
}

async function bulkDeleteRoles(request: Request): Promise<Response> {
  const guard = requirePageLevel(request, "roles", "edit")
  if ("response" in guard) return guard.response

  const body = await readJson(request)
  if (!body) return fail("invalid_request", "A JSON body is required.", 400)

  const ids = parseRoleIds(body.ids)
  if (!ids) {
    return fail(
      "invalid_request",
      "A non-empty ids array of strings is required.",
      400
    )
  }

  // One pass over Users per action instead of one full scan per selected id.
  const heldRoleIds = new Set(users.all().flatMap((user) => userRoleIds(user)))

  let deleted = 0
  const failed: BulkFailure[] = []
  for (const id of ids) {
    const target = roles.findFirst((query) => query.where({ id }))
    if (!target) {
      failed.push({ id, reason: "not_found" })
      continue
    }
    if (isSystemRole(id)) {
      failed.push({ id, reason: "system_role" })
      continue
    }
    if (heldRoleIds.has(id)) {
      failed.push({ id, reason: "referenced" })
      continue
    }
    if (solePageAdminPages("role", id).length > 0) {
      failed.push({ id, reason: "page_admin" })
      continue
    }
    await removeSubjectFromAllPages("role", id, guard.actor.id)
    roles.delete(target)
    deleted += 1
  }

  return ok({ deleted, failed })
}

type ImportCreateData = {
  title: string
  description: string | null
  status: TaskStatus
  priority: TaskPriority | null
  assigneeId: string | null
  dueDate: string | null
}

type ImportUpdateData = {
  title?: string
  description?: string | null
  status?: TaskStatus
  priority?: TaskPriority | null
  assigneeId?: string | null
  dueDate?: string | null
}

type ImportClassification =
  | { line: number; action: "create"; data: ImportCreateData }
  | {
      line: number
      action: "update"
      id: string
      target: TaskEntity
      data: ImportUpdateData
    }
  | { line: number; action: "invalid"; reason: string }

function isEmptyImportCell(value: string): boolean {
  return value.trim() === ""
}

function findUserByEmail(email: string): UserEntity | undefined {
  const needle = email.trim().toLowerCase()
  return users.all().find((user) => user.email.toLowerCase() === needle)
}

function classifyImportRow(
  row: TaskImportRow,
  idCounts: ReadonlyMap<string, number>
): ImportClassification {
  const has = (column: keyof TaskImportRow): boolean =>
    Object.prototype.hasOwnProperty.call(row, column)

  const rawId = row.id
  const updateId =
    rawId !== undefined && !isEmptyImportCell(rawId) ? rawId : undefined
  let target: TaskEntity | undefined

  if (updateId !== undefined) {
    if ((idCounts.get(updateId) ?? 0) > 1) {
      return { line: row.line, action: "invalid", reason: "duplicate_id" }
    }
    target = tasks.findFirst((query) => query.where({ id: updateId }))
    if (!target) {
      return { line: row.line, action: "invalid", reason: "not_found" }
    }
  }
  const isUpdate = updateId !== undefined

  let title: string | undefined
  if (has("title")) {
    const raw = row.title ?? ""
    if (isEmptyImportCell(raw)) {
      return { line: row.line, action: "invalid", reason: "invalid_title" }
    }
    title = raw
  } else if (!isUpdate) {
    return { line: row.line, action: "invalid", reason: "invalid_title" }
  }

  let status: TaskStatus | undefined
  if (has("status")) {
    const raw = row.status ?? ""
    if (isEmptyImportCell(raw)) {
      if (isUpdate) {
        return { line: row.line, action: "invalid", reason: "invalid_status" }
      }
      status = "todo"
    } else if (!isStatus(raw)) {
      return { line: row.line, action: "invalid", reason: "invalid_status" }
    } else {
      status = raw
    }
  } else if (!isUpdate) {
    status = "todo"
  }

  let priority: TaskPriority | null | undefined
  if (has("priority")) {
    const raw = row.priority ?? ""
    if (isEmptyImportCell(raw)) {
      priority = null
    } else if (!isPriority(raw)) {
      return { line: row.line, action: "invalid", reason: "invalid_priority" }
    } else {
      priority = raw
    }
  }

  let description: string | null | undefined
  if (has("description")) {
    const raw = row.description ?? ""
    description = isEmptyImportCell(raw) ? null : raw
  }

  let assigneeId: string | null | undefined
  if (has("assignee")) {
    const raw = row.assignee ?? ""
    if (isEmptyImportCell(raw)) {
      assigneeId = null
    } else {
      const assignee = findUserByEmail(raw)
      if (!assignee) {
        return { line: row.line, action: "invalid", reason: "unknown_assignee" }
      }
      assigneeId = assignee.id
    }
  }

  let dueDate: string | null | undefined
  if (has("dueDate")) {
    const raw = row.dueDate ?? ""
    if (isEmptyImportCell(raw)) {
      dueDate = null
    } else {
      const parsed = dueDateWriteSchema.safeParse(raw)
      if (!parsed.success) {
        return { line: row.line, action: "invalid", reason: "invalid_due_date" }
      }
      dueDate = normalizeDueDateInstant(parsed.data)
    }
  }

  if (updateId !== undefined && target) {
    const data: ImportUpdateData = {}
    if (has("title")) data.title = title
    if (has("description")) data.description = description
    if (has("status")) data.status = status
    if (has("priority")) data.priority = priority
    if (has("assignee")) data.assigneeId = assigneeId
    if (has("dueDate")) data.dueDate = dueDate
    return { line: row.line, action: "update", id: updateId, target, data }
  }

  return {
    line: row.line,
    action: "create",
    data: {
      title: title as string,
      description: description ?? null,
      status: status as TaskStatus,
      priority: priority ?? null,
      assigneeId: assigneeId ?? null,
      dueDate: dueDate ?? null,
    },
  }
}

function classifyImportRows(rows: TaskImportRow[]): ImportClassification[] {
  const idCounts = new Map<string, number>()
  for (const row of rows) {
    if (row.id !== undefined && !isEmptyImportCell(row.id)) {
      idCounts.set(row.id, (idCounts.get(row.id) ?? 0) + 1)
    }
  }
  return rows.map((row) => classifyImportRow(row, idCounts))
}

function toPlanEntry(item: ImportClassification): TaskImportPlanEntry {
  if (item.action === "invalid") {
    return { line: item.line, action: "invalid", reason: item.reason }
  }
  if (item.action === "update") {
    return { line: item.line, action: "update", id: item.id }
  }
  return { line: item.line, action: "create" }
}

/**
 * Classifies parsed CSV rows and either returns the preview plan or applies
 * the valid rows best-effort. Both modes share `classifyImportRows`, so the
 * preview cannot disagree with the write.
 */
async function importTasks(request: Request): Promise<Response> {
  // Import follows Tasks edit (ADR-0027 amendment to ADR-0021): a member with
  // Tasks edit may import; there is no separate Administrator-only check. The
  // Tasks manifest claims POST /api/tasks/import at edit.
  const guard = requireEndpoint(
    request,
    { method: "POST", path: requestPath(request) },
    "edit"
  )
  if ("response" in guard) return guard.response

  const rawBody = await request.text()
  if (new TextEncoder().encode(rawBody).byteLength > TASK_IMPORT_MAX_BYTES) {
    return fail("payload_too_large", "An import is limited to 5 MB.", 400)
  }

  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    return fail("invalid_request", "A JSON body is required.", 400)
  }

  const parsed = taskImportRequestSchema.safeParse(body)
  if (!parsed.success) {
    return fail(
      "invalid_request",
      "A dryRun flag and a rows array are required.",
      400
    )
  }
  if (parsed.data.rows.length > TASK_IMPORT_MAX_ROWS) {
    return fail("too_many_rows", "An import is limited to 5,000 rows.", 400)
  }

  const classifications = classifyImportRows(parsed.data.rows)

  if (parsed.data.dryRun) {
    const plan = classifications.map(toPlanEntry)
    const summary = { create: 0, update: 0, invalid: 0 }
    for (const entry of plan) {
      if (entry.action === "create") summary.create += 1
      else if (entry.action === "update") summary.update += 1
      else summary.invalid += 1
    }
    return ok({ plan, summary })
  }

  const results: TaskImportResultEntry[] = []
  const createdIds: string[] = []
  const updatedIds: string[] = []
  let created = 0
  let updated = 0
  let failed = 0

  for (const item of classifications) {
    if (item.action === "invalid") {
      results.push({ line: item.line, status: "failed", reason: item.reason })
      failed += 1
      continue
    }

    const timestamp = new Date().toISOString()
    if (item.action === "create") {
      const task = await tasks.create({
        id: `tsk_${crypto.randomUUID()}`,
        ...item.data,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      results.push({ line: item.line, status: "created", id: task.id })
      createdIds.push(task.id)
      created += 1
      continue
    }

    await tasks.update(item.target, {
      data(draft) {
        if (item.data.title !== undefined) draft.title = item.data.title
        if (item.data.description !== undefined) {
          draft.description = item.data.description
        }
        if (item.data.status !== undefined) draft.status = item.data.status
        if (item.data.priority !== undefined)
          draft.priority = item.data.priority
        if (item.data.assigneeId !== undefined) {
          draft.assigneeId = item.data.assigneeId
        }
        if (item.data.dueDate !== undefined) draft.dueDate = item.data.dueDate
        draft.updatedAt = timestamp
      },
      strict: true,
    })
    results.push({ line: item.line, status: "updated", id: item.id })
    updatedIds.push(item.id)
    updated += 1
  }

  publishTaskLiveEvent("created", createdIds)
  publishTaskLiveEvent("updated", updatedIds)
  return ok({ results, summary: { created, updated, failed } })
}

/**
 * The minimal, honest summary the `reports` fixture Page returns. The Task
 * count comes from the live store; `generatedAt` records when it was computed.
 */
function reportsSummary(): { totalTasks: number; generatedAt: string } {
  return { totalTasks: tasks.all().length, generatedAt: new Date().toISOString() }
}

export const dataHandlers = [
  // ---- auth ----
  http.post("*/api/auth/register", async ({ request }) => {
    const body = await readJson(request)
    return respond(await registerUser(body?.name, body?.email, body?.password))
  }),

  http.post("*/api/auth/login", async ({ request }) => {
    const body = await readJson(request)
    return respond(await loginUser(body?.email, body?.password))
  }),

  http.post("*/api/auth/google", async ({ request }) => {
    const body = await readJson(request)
    return respond(await googleLogin(body?.idToken))
  }),

  http.post("*/api/auth/refresh", async ({ request }) => {
    const body = await readJson(request)
    return respond(refreshAccessToken(body?.refreshToken))
  }),

  http.post("*/api/auth/logout", ({ request }) => {
    if (!getAuthUser(request)) {
      return fail("unauthorized", "Authentication required.", 401)
    }
    return new HttpResponse(null, { status: 204 })
  }),

  http.post("*/api/auth/forgot-password", async ({ request }) => {
    const body = await readJson(request)
    const result = await requestPasswordReset(body?.email)
    // The contract promises an empty body so the token can never leak through
    // the response, including on the accepted path.
    if (result.status === 202) return new HttpResponse(null, { status: 202 })
    return respond(result)
  }),

  http.post("*/api/auth/reset-password", async ({ request }) => {
    const body = await readJson(request)
    const result = await resetPassword(body?.token, body?.newPassword)
    // The contract promises no body on success, so the consumed token cannot
    // leak back through the response.
    if (result.status === 204) return new HttpResponse(null, { status: 204 })
    return respond(result)
  }),

  // ---- users ----
  http.get("*/api/users/me", ({ request }) => {
    const caller = getAuthUser(request)
    if (!caller) return fail("unauthorized", "Authentication required.", 401)
    return ok(toPublicUser(caller))
  }),

  http.patch("*/api/users/me", async ({ request }) => {
    const caller = getAuthUser(request)
    if (!caller) return fail("unauthorized", "Authentication required.", 401)

    const body = await readJson(request)
    const name = body?.name
    if (typeof name !== "string") {
      return fail("invalid_request", "A name is required.", 400)
    }
    const trimmed = name.trim()
    if (trimmed.length === 0 || trimmed.length > 100) {
      return fail(
        "invalid_request",
        "The name must be between 1 and 100 characters.",
        400
      )
    }

    const updated = await users.update(caller, {
      data(draft) {
        draft.name = trimmed
        draft.updatedAt = new Date().toISOString()
        draft.updatedBy = caller.id
      },
      strict: true,
    })
    return ok(toPublicUser(updated))
  }),

  http.get("*/api/users", ({ request }) => listUsers(request)),

  http.put("*/api/users/:id/roles", async ({ request, params }) => {
    const guard = requirePageLevel(request, "users", "edit")
    if ("response" in guard) return guard.response
    const actor = guard.actor

    const id = pathParam(params.id)
    const target = id
      ? users.findFirst((query) => query.where({ id }))
      : undefined
    if (!target) return fail("not_found", "User not found.", 404)

    const body = await readJson(request)
    if (!body) return fail("invalid_request", "A JSON body is required.", 400)

    // Validate everything before writing so a rejection never mutates.
    const validation = validateRoleSetSubmission(body.roleIds, target)
    if (!validation.ok) {
      return fail(validation.code, validation.message, validation.status)
    }
    const roleIds = validation.roleIds

    // Administrator carve-out: only an Administrator may change whether the
    // target holds the Administrator System Role.
    const currentAdmin = userHoldsRole(target, ADMIN_ROLE_ID)
    const nextAdmin = holdsRole(roleIds, ADMIN_ROLE_ID)
    if (!isAdministrator(actor) && currentAdmin !== nextAdmin) {
      return fail(
        "forbidden",
        "Only an Administrator can grant or remove the Administrator Role.",
        403
      )
    }

    if (wouldRemoveLastAdministrator(target, roleIds)) {
      return fail(
        "last_administrator",
        "The last Administrator cannot be demoted; assign the Administrator Role to another User first.",
        409
      )
    }

    const now = new Date().toISOString()
    const updated = await users.update(target, {
      data(draft) {
        draft.roleIds = [...roleIds]
        // The record becomes set-only; drop the legacy scalar so the two
        // storage shapes cannot disagree.
        delete draft.roleId
        draft.updatedAt = now
        draft.updatedBy = actor.id
      },
      strict: true,
    })
    return ok(toPublicUser(updated))
  }),

  http.delete("*/api/users/:id", async ({ request, params }) => {
    const guard = requirePageLevel(request, "users", "edit")
    if ("response" in guard) return guard.response
    const actor = guard.actor
    const id = pathParam(params.id)
    const target = id
      ? users.findFirst((query) => query.where({ id }))
      : undefined
    if (!target) return fail("not_found", "User not found.", 404)
    // Administrator carve-out: only an Administrator may delete a User holding
    // the Administrator System Role.
    if (!isAdministrator(actor) && userHoldsRole(target, ADMIN_ROLE_ID)) {
      return fail(
        "forbidden",
        "Only an Administrator can delete a User holding the Administrator Role.",
        403
      )
    }
    const orphaned = solePageAdminPages("user", target.id)
    if (orphaned.length > 0) {
      return fail(
        "last_page_admin",
        `Cannot delete this User: they are the sole Page admin of ${orphaned.join(", ")}.`,
        409
      )
    }
    await removeSubjectFromAllPages("user", target.id, actor.id)
    users.delete(target)
    return new HttpResponse(null, { status: 204 })
  }),

  // ---- tasks ----
  http.get("*/api/tasks", ({ request }) => listTasks(request)),

  http.get("*/api/tasks/export", ({ request }) => exportTasks(request)),

  http.post("*/api/tasks", async ({ request }) => {
    const guard = requireEndpoint(
      request,
      { method: "POST", path: requestPath(request) },
      "edit"
    )
    if ("response" in guard) return guard.response
    const actor = guard.actor
    const body = await readJson(request)
    if (!body || typeof body.title !== "string" || body.title.trim() === "") {
      return fail("invalid_request", "A title is required.", 400)
    }
    const dueDate = dueDateWriteSchema.safeParse(body.dueDate)
    if (!dueDate.success) {
      return fail(
        "invalid_request",
        "dueDate must be an ISO 8601 date-time.",
        400
      )
    }
    const timestamp = new Date().toISOString()
    const task = await tasks.create({
      id: `tsk_${crypto.randomUUID()}`,
      title: body.title,
      description:
        typeof body.description === "string" ? body.description : null,
      status: isStatus(body.status) ? body.status : "todo",
      priority: isPriority(body.priority) ? body.priority : null,
      assigneeId:
        body.assigneeId === null
          ? null
          : typeof body.assigneeId === "string"
            ? body.assigneeId
            : actor.id,
      dueDate: normalizeDueDateInstant(dueDate.data ?? null),
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    publishTaskLiveEvent("created", [task.id])
    return ok(toPublicTask(task), 201)
  }),

  http.patch("*/api/tasks/bulk", ({ request }) => bulkUpdateTasks(request)),

  http.post("*/api/tasks/import", ({ request }) => importTasks(request)),

  http.get("*/api/tasks/:id", ({ request, params }) => {
    // The Tasks manifest owns GET /api/tasks/{id} at view level.
    const guard = requireEndpoint(
      request,
      { method: "GET", path: requestPath(request) },
      "view"
    )
    if ("response" in guard) return guard.response
    const id = pathParam(params.id)
    const target = id
      ? tasks.findFirst((query) => query.where({ id }))
      : undefined
    if (!target) return fail("not_found", "Task not found.", 404)
    return ok(toPublicTask(target))
  }),

  http.patch("*/api/tasks/:id", async ({ request, params }) => {
    const guard = requireEndpoint(
      request,
      { method: "PATCH", path: requestPath(request) },
      "edit"
    )
    if ("response" in guard) return guard.response
    const actor = guard.actor
    const id = pathParam(params.id)
    const target = id
      ? tasks.findFirst((query) => query.where({ id }))
      : undefined
    if (!target) return fail("not_found", "Task not found.", 404)
    if (!isAdministrator(actor) && target.assigneeId !== actor.id) {
      return fail("forbidden", "You can only update your own tasks.", 403)
    }

    const body = await readJson(request)
    const dueDate = dueDateWriteSchema.safeParse(body?.dueDate)
    if (!dueDate.success) {
      return fail(
        "invalid_request",
        "dueDate must be an ISO 8601 date-time.",
        400
      )
    }
    const updated = await tasks.update(target, {
      data(draft) {
        if (typeof body?.title === "string" && body.title.trim() !== "") {
          draft.title = body.title
        }
        if (
          typeof body?.description === "string" ||
          body?.description === null
        ) {
          draft.description = body.description
        }
        if (isStatus(body?.status)) draft.status = body.status
        if (isPriority(body?.priority) || body?.priority === null) {
          draft.priority = body.priority
        }
        if (typeof body?.assigneeId === "string" || body?.assigneeId === null) {
          draft.assigneeId = body.assigneeId
        }
        if (body?.dueDate !== undefined) {
          draft.dueDate = normalizeDueDateInstant(dueDate.data ?? null)
        }
        draft.updatedAt = new Date().toISOString()
      },
      strict: true,
    })
    publishTaskLiveEvent("updated", [updated.id])
    return ok(toPublicTask(updated))
  }),

  http.delete("*/api/tasks/:id", ({ request, params }) => {
    const guard = requireEndpoint(
      request,
      { method: "DELETE", path: requestPath(request) },
      "edit"
    )
    if ("response" in guard) return guard.response
    const actor = guard.actor
    const id = pathParam(params.id)
    const target = id
      ? tasks.findFirst((query) => query.where({ id }))
      : undefined
    if (!target) return fail("not_found", "Task not found.", 404)
    if (!isAdministrator(actor) && target.assigneeId !== actor.id) {
      return fail("forbidden", "You can only delete your own tasks.", 403)
    }
    tasks.delete(target)
    publishTaskLiveEvent("deleted", [target.id])
    return new HttpResponse(null, { status: 204 })
  }),

  // ---- dashboard ----
  http.get("*/api/dashboard/summary", ({ request }) => {
    // The Dashboard manifest owns GET /api/dashboard/summary at view level.
    const guard = requireEndpoint(
      request,
      { method: "GET", path: requestPath(request) },
      "view"
    )
    if ("response" in guard) return guard.response
    return ok(summarizeTasks(tasks.all(), users.all()))
  }),

  // ---- reports ----
  http.get("*/api/reports/summary", ({ request }) => {
    // The reports manifest owns GET /api/reports/summary at view level.
    const guard = requireEndpoint(
      request,
      { method: "GET", path: requestPath(request) },
      "view"
    )
    if ("response" in guard) return guard.response
    return ok(reportsSummary())
  }),

  http.post("*/api/reports/refresh", ({ request }) => {
    // Refreshing writes a fresh summary, so the reports manifest claims it at
    // edit level.
    const guard = requireEndpoint(
      request,
      { method: "POST", path: requestPath(request) },
      "edit"
    )
    if ("response" in guard) return guard.response
    return ok(reportsSummary())
  }),

  // ---- pages ----
  http.post("*/api/pages", async ({ request }) => {
    const actor = getAuthUser(request)
    if (!actor) return fail("unauthorized", "Authentication required.", 401)
    // Creation is an administrative act: it checks the actor's Roles, not Page
    // access, so a delegated Page admin cannot create Pages (ADR-0028).
    if (!isAdministrator(actor)) {
      return fail(
        "forbidden",
        "Only an Administrator can create a Page.",
        403
      )
    }
    const body = await readJson(request)
    const result = await createPage(actor, body)
    if (!result.ok) return fail(result.code, result.message, result.status)
    return ok(result.page, 201)
  }),

  http.get("*/api/pages", ({ request }) => {
    const actor = getAuthUser(request)
    if (!actor) return fail("unauthorized", "Authentication required.", 401)
    return ok(listPagesForActor(actor))
  }),

  http.get("*/api/pages/:id", ({ request, params }) => {
    const actor = getAuthUser(request)
    if (!actor) return fail("unauthorized", "Authentication required.", 401)
    const id = pathParam(params.id)
    if (!isPageId(id)) return fail("not_found", "Page not found.", 404)
    // Existence precedes authorization so an unknown slug is 404, not 403.
    const page = getPageProjection(id)
    if (!page) return fail("not_found", "Page not found.", 404)
    if (!pageAccessOf(actor)(id).administer) {
      return fail("forbidden", "You cannot administer this Page.", 403)
    }
    return ok(page)
  }),

  http.patch("*/api/pages/:id", async ({ request, params }) => {
    const actor = getAuthUser(request)
    if (!actor) return fail("unauthorized", "Authentication required.", 401)
    const id = pathParam(params.id)
    if (!isPageId(id)) return fail("not_found", "Page not found.", 404)
    // Existence precedes authorization so an unknown slug is 404, not 403.
    if (!getPageProjection(id)) {
      return fail("not_found", "Page not found.", 404)
    }
    // Administrators and that Page's Page admins may update metadata/status.
    if (!pageAccessOf(actor)(id).administer) {
      return fail("forbidden", "You cannot administer this Page.", 403)
    }
    const body = await readJson(request)
    const result = await updatePage(actor, id, body)
    if (!result.ok) return fail(result.code, result.message, result.status)
    return ok(result.page)
  }),

  http.put("*/api/pages/:id", async ({ request, params }) => {
    const actor = getAuthUser(request)
    if (!actor) return fail("unauthorized", "Authentication required.", 401)
    const id = pathParam(params.id)
    if (!isPageId(id)) return fail("not_found", "Page not found.", 404)
    // Existence precedes authorization so an unknown slug is 404, not 403.
    if (!getPageProjection(id)) {
      return fail("not_found", "Page not found.", 404)
    }
    if (!pageAccessOf(actor)(id).administer) {
      return fail("forbidden", "You cannot administer this Page.", 403)
    }
    const body = await readJson(request)
    const result = await replacePageSettings(actor, id, body)
    if (!result.ok) return fail(result.code, result.message, result.status)
    return ok(result.page)
  }),

  http.delete("*/api/pages/:id", async ({ request, params }) => {
    const actor = getAuthUser(request)
    if (!actor) return fail("unauthorized", "Authentication required.", 401)
    const id = pathParam(params.id)
    if (!isPageId(id)) return fail("not_found", "Page not found.", 404)
    // Deletion is an administrative act (ADR-0028): a Page admin who can
    // administer the Page still cannot remove it. The service checks the
    // remaining System/Home protections before deleting.
    const result = await deletePage(actor, id)
    if (!result.ok) return fail(result.code, result.message, result.status)
    return new HttpResponse(null, { status: 204 })
  }),

  // ---- roles ----
  http.get("*/api/roles", ({ request }) => listRoles(request)),

  http.post("*/api/roles", ({ request }) => createRole(request)),

  http.patch("*/api/roles/bulk", ({ request }) => bulkUpdateRoles(request)),

  http.post("*/api/roles/bulk-delete", ({ request }) =>
    bulkDeleteRoles(request)
  ),

  http.get("*/api/roles/:id", ({ request, params }) =>
    getRole(request, pathParam(params.id))
  ),

  http.patch("*/api/roles/:id", ({ request, params }) =>
    updateRole(request, pathParam(params.id))
  ),

  http.delete("*/api/roles/:id", ({ request, params }) =>
    deleteRole(request, pathParam(params.id))
  ),

  // ---- password ----
  http.put("*/api/password", async ({ request }) => {
    const actor = getAuthUser(request)
    if (!actor) return fail("unauthorized", "Authentication required.", 401)
    const body = await readJson(request)
    if (
      !body ||
      typeof body.currentPassword !== "string" ||
      typeof body.newPassword !== "string"
    ) {
      return fail(
        "invalid_request",
        "currentPassword and newPassword are required.",
        400
      )
    }
    // A Google-only User has a null stored password, which can never equal the
    // validated string body.currentPassword, so this naturally rejects them.
    // This is defense in depth behind the hidden Profile form rather than a
    // reachable UI path.
    if (actor.password !== body.currentPassword) {
      return fail("invalid_credentials", "Current password is incorrect.", 401)
    }
    const newPassword = body.newPassword
    await users.update(actor, {
      data(draft) {
        draft.password = newPassword
        // The contract documents the User as the last updater of its own
        // credential, so the password write refreshes the Audit fields too.
        draft.updatedAt = new Date().toISOString()
        draft.updatedBy = actor.id
      },
      strict: true,
    })
    return new HttpResponse(null, { status: 204 })
  }),
]
