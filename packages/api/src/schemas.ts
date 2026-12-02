import { z } from "zod"

import {
  PAGE_ACCESS_MODES,
  PAGE_DESCRIPTION_MAX,
  PAGE_ICON_NAMES,
  PAGE_ORDER_MAX,
  PAGE_ORDER_MIN,
  PAGE_PERMISSION_LEVELS,
  PAGE_SECTIONS,
  PAGE_SLUG_PATTERN,
  PAGE_STATUSES,
  PAGE_SUBJECT_TYPES,
  PAGE_TITLE_MAX,
} from "./page-definition"

/**
 * Zod schemas shared by the mock backend and the web features that validate
 * form values. Kept separate from `collections.ts` so route modules can import
 * schema values without dragging `@msw/data` and the mock collections into
 * their chunks.
 */
export const roleStatusSchema = z.enum(["active", "inactive"])
export const taskStatusSchema = z.enum([
  "todo",
  "in-progress",
  "done",
  "blocked",
])
export const taskPrioritySchema = z.enum(["low", "medium", "high"])

export type RoleStatus = z.infer<typeof roleStatusSchema>
export type TaskStatus = z.infer<typeof taskStatusSchema>
export type TaskPriority = z.infer<typeof taskPrioritySchema>

/** A persisted Role record, matching the `Role` contract schema. */
export const roleRecordSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  status: roleStatusSchema,
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  // Audit fields are optional on stored records so legacy/seeded rows remain
  // valid; reads project the nullable defaults the contract requires.
  createdBy: z.string().nullable().optional(),
  updatedBy: z.string().nullable().optional(),
})

/** The Role identity and display summary embedded in a User response. */
export const roleSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  status: roleStatusSchema,
})

export const userRecordSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    email: z.string().email(),
    /**
     * The legacy scalar Role id. Accepted only so records persisted before Role
     * sets existed remain readable; reads normalize it to a one-element set and
     * the next write drops it. All new writes store `roleIds` instead.
     */
    roleId: z.string().optional(),
    /**
     * The Role ids the User holds. Non-empty; a User always holds at least one
     * Role. New writes store the set here and omit the legacy scalar.
     */
    roleIds: z.array(z.string()).min(1).optional(),
    // Null for a Google-only User provisioned by Google sign-in. A Password
    // reset can set a first password later; legacy records always have one.
    password: z.string().nullable(),
    // The Google subject for a Federated identity. Stored only: it is never
    // exposed by any public projection. Optional so legacy/seeded records stay
    // valid.
    googleSub: z.string().nullable().optional(),
    // Optional while stored so seeded/legacy records stay valid; reads treat an
    // absent version as zero. A Password reset bumps it to revoke old sessions.
    passwordVersion: z.number().optional(),
    createdAt: z.string(),
    // Optional while stored so seeded/legacy records stay valid; responses fall
    // back to `createdAt` and to null for the Audit actor fields.
    updatedAt: z.string().optional(),
    createdBy: z.string().nullable().optional(),
    updatedBy: z.string().nullable().optional(),
  })
  .superRefine((user, ctx) => {
    if (user.roleId === undefined && user.roleIds === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["roleId"],
        message: "A User must store a roleId or a non-empty roleIds array.",
      })
    }
  })

/** How long a Reset token stays valid after it is requested. */
export const RESET_TOKEN_TTL_MS = 30 * 60 * 1000

/**
 * A persisted Reset token (ADR-0024). `userId` is null when the requested
 * address matched no live User; the pending record still exists so an unknown,
 * a Deleted, and a registered address behave identically. `usedAt` marks a
 * consumed token so it cannot be replayed.
 */
export const resetTokenRecordSchema = z.object({
  token: z.string(),
  /** The normalized email address the reset was requested for. */
  email: z.email(),
  /** The live User the token authorises, or null for an unknown address. */
  userId: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
  usedAt: z.string().nullable().optional(),
})

/**
 * A stored Due date is a UTC instant. The date-only branch keeps legacy
 * persisted records readable during the migration; reads normalize them to a
 * UTC instant (see `dates.ts`).
 */
export const dueDateSchema = z
  .union([z.string().datetime(), z.string().date()])
  .nullable()
  .optional()

/**
 * A Due date accepted by write requests: only a date-time instant or null.
 * Date-only values are rejected so new writes cannot create legacy records.
 */
export const dueDateWriteSchema = z
  .string()
  .datetime({ offset: true })
  .nullable()
  .optional()

/** An ISO 8601 date-time instant with an explicit offset (or `Z`). */
export const dateTimeSchema = z.string().datetime({ offset: true })

/**
 * A stored Page definition (ADR-0028): the definition plus its access settings.
 * The definition owns identity, metadata, navigation placement, lifecycle, and
 * Home membership; the slug is the stable id.
 */
export const pageSlugSchema = z.string().regex(new RegExp(PAGE_SLUG_PATTERN))
export const pageStatusSchema = z.enum(PAGE_STATUSES)
export const pageSectionSchema = z.enum(PAGE_SECTIONS)
export const pageIconSchema = z.enum(PAGE_ICON_NAMES)
export const pageLocalizedTextSchema = z.object({
  en: z.string().min(1).max(PAGE_TITLE_MAX),
  vi: z.string().min(1).max(PAGE_TITLE_MAX).optional(),
})
export const pageLocalizedDescriptionSchema = z.object({
  en: z.string().max(PAGE_DESCRIPTION_MAX).optional(),
  vi: z.string().max(PAGE_DESCRIPTION_MAX).optional(),
})

/** Page access settings (ADR-0027) and the definition fields (ADR-0028). */
export const pageAccessModeSchema = z.enum(PAGE_ACCESS_MODES)
export const pageSubjectTypeSchema = z.enum(PAGE_SUBJECT_TYPES)
export const pagePermissionLevelSchema = z.enum(PAGE_PERMISSION_LEVELS)
export const pageSubjectSchema = z.object({
  type: pageSubjectTypeSchema,
  id: z.string(),
})
export const pagePermissionSchema = z.object({
  type: pageSubjectTypeSchema,
  id: z.string(),
  level: pagePermissionLevelSchema,
})
export const storedPageDefinitionSchema = z.object({
  id: pageSlugSchema,
  system: z.boolean(),
  status: pageStatusSchema,
  title: pageLocalizedTextSchema,
  description: pageLocalizedDescriptionSchema.nullable(),
  icon: pageIconSchema,
  section: pageSectionSchema.nullable(),
  order: z.number().int().min(PAGE_ORDER_MIN).max(PAGE_ORDER_MAX),
  isHome: z.boolean(),
  accessMode: pageAccessModeSchema,
  admins: z.array(pageSubjectSchema),
  permissions: z.array(pagePermissionSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
  createdBy: z.string().nullable().optional(),
  updatedBy: z.string().nullable().optional(),
})

export type { PageAccessMode } from "./page-definition"
export type PageSubjectRecord = z.infer<typeof pageSubjectSchema>
export type PagePermissionRecord = z.infer<typeof pagePermissionSchema>
export type StoredPageDefinition = z.infer<typeof storedPageDefinitionSchema>

export const taskRecordSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable().optional(),
  status: taskStatusSchema,
  priority: taskPrioritySchema.nullable().optional(),
  assigneeId: z.string().nullable().optional(),
  dueDate: dueDateSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  // Optional while stored; reads project the nullable defaults.
  createdBy: z.string().nullable().optional(),
  updatedBy: z.string().nullable().optional(),
})

export type UserRecord = z.infer<typeof userRecordSchema>
export type ResetTokenRecord = z.infer<typeof resetTokenRecordSchema>
export type TaskRecord = z.infer<typeof taskRecordSchema>
export type RoleRecord = z.infer<typeof roleRecordSchema>
export type RoleSummary = z.infer<typeof roleSummarySchema>

/**
 * The Role ids a stored User holds, normalized from either storage shape. A
 * legacy record with a scalar `roleId` reads as a one-element Role set; a newer
 * record stores the set in `roleIds`. Returns a fresh array so callers cannot
 * mutate stored data.
 */
export function userRoleIds(
  user: Pick<UserRecord, "roleId" | "roleIds">
): string[] {
  if (user.roleIds && user.roleIds.length > 0) return [...user.roleIds]
  return user.roleId === undefined ? [] : [user.roleId]
}

/**
 * The seven Task CSV columns, in file order, shared by Export and Import so the
 * two cannot drift. `createdAt` and `updatedAt` are deliberately absent: they
 * are not importable (ADR-0021). This module is browser-safe, so both the web
 * client and the mock backend import the same list and limits.
 */
export const TASK_CSV_COLUMNS = [
  "id",
  "title",
  "description",
  "status",
  "priority",
  "assignee",
  "dueDate",
] as const

export type TaskCsvColumn = (typeof TASK_CSV_COLUMNS)[number]

/**
 * Import limits, enforced by the dialog and re-checked by the endpoint. One
 * definition keeps the client and server ceilings from drifting.
 */
export const TASK_IMPORT_MAX_ROWS = 5000
export const TASK_IMPORT_MAX_BYTES = 5 * 1024 * 1024

/**
 * A parsed CSV row for the Task import. `line` is its 1-based position in the
 * file; every other key is present only when the header contains that column.
 * Values are left as strings so the classification can report Row failures
 * for bad enums and dates instead of rejecting the whole request.
 */
export const taskImportRowSchema = z.object({
  line: z.number().int().positive(),
  id: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  status: z.string().optional(),
  priority: z.string().optional(),
  assignee: z.string().optional(),
  dueDate: z.string().optional(),
})

export const taskImportRequestSchema = z.object({
  dryRun: z.boolean(),
  rows: z.array(taskImportRowSchema),
})

export const taskImportActionSchema = z.enum(["create", "update", "invalid"])

export const taskImportPlanEntrySchema = z.object({
  line: z.number().int().positive(),
  action: taskImportActionSchema,
  id: z.string().optional(),
  reason: z.string().optional(),
})

export const taskImportPreviewSummarySchema = z.object({
  create: z.number().int().nonnegative(),
  update: z.number().int().nonnegative(),
  invalid: z.number().int().nonnegative(),
})

export const taskImportPreviewResponseSchema = z.object({
  plan: z.array(taskImportPlanEntrySchema),
  summary: taskImportPreviewSummarySchema,
})

export const taskImportResultStatusSchema = z.enum([
  "created",
  "updated",
  "failed",
])

export const taskImportResultEntrySchema = z.object({
  line: z.number().int().positive(),
  status: taskImportResultStatusSchema,
  id: z.string().optional(),
  reason: z.string().optional(),
})

export const taskImportApplySummarySchema = z.object({
  created: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
})

export const taskImportApplyResponseSchema = z.object({
  results: z.array(taskImportResultEntrySchema),
  summary: taskImportApplySummarySchema,
})

export type TaskImportRow = z.infer<typeof taskImportRowSchema>
export type TaskImportRequest = z.infer<typeof taskImportRequestSchema>
export type TaskImportPlanEntry = z.infer<typeof taskImportPlanEntrySchema>
export type TaskImportPreviewResponse = z.infer<
  typeof taskImportPreviewResponseSchema
>
export type TaskImportResultEntry = z.infer<typeof taskImportResultEntrySchema>
export type TaskImportApplyResponse = z.infer<
  typeof taskImportApplyResponseSchema
>
export type TaskImportAction = z.infer<typeof taskImportActionSchema>
export type TaskImportResultStatus = z.infer<
  typeof taskImportResultStatusSchema
>

/** Priority buckets include tasks that have no Priority. */
export const taskPriorityBucketSchema = z.union([
  taskPrioritySchema,
  z.literal("unassigned"),
])

/**
 * The Task summary the Dashboard renders. `byStatus` and `byPriority` are
 * zero-filled in the API so the charts always receive the same categories.
 * `completionRate` is a fraction in [0, 1]; a store with no Tasks reports 0.
 */
export const dashboardSummarySchema = z.object({
  totals: z.object({
    total: z.number().int().nonnegative(),
    open: z.number().int().nonnegative(),
    overdue: z.number().int().nonnegative(),
    completionRate: z.number().min(0).max(1),
  }),
  byStatus: z.array(
    z.object({
      status: taskStatusSchema,
      count: z.number().int().nonnegative(),
    })
  ),
  byPriority: z.array(
    z.object({
      priority: taskPriorityBucketSchema,
      count: z.number().int().nonnegative(),
    })
  ),
  byAssignee: z.array(
    z.object({
      assigneeId: z.string().nullable(),
      /** Empty for the Unassigned bucket; the client supplies its label. */
      name: z.string(),
      count: z.number().int().nonnegative(),
    })
  ),
  generatedAt: dateTimeSchema,
})

export type TaskPriorityBucket = z.infer<typeof taskPriorityBucketSchema>
export type DashboardSummary = z.infer<typeof dashboardSummarySchema>
