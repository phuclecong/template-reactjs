import { Collection } from "@msw/data"
import { persist } from "@msw/data/extensions/persist"

import { ADMIN_ROLE_ID, MEMBER_ROLE_ID } from "./policy"
import {
  storedPageDefinitionSchema,
  resetTokenRecordSchema,
  roleRecordSchema,
  taskRecordSchema,
  userRecordSchema,
  type StoredPageDefinition,
  type RoleRecord,
  type TaskPriority,
  type TaskStatus,
} from "./schemas"

// Re-export the schema module so existing internal consumers keep their
// imports. Browser code that only needs schema values should import
// `@workspace/api/schemas` directly, which avoids pulling `@msw/data` in.
export * from "./schemas"

// `persist()` is browser-only (a no-op in Node) and hydrates these collections
// from localStorage on construction, so records survive a page reload. The
// smoke tests run in Node and are unaffected.
export const users = new Collection({
  schema: userRecordSchema,
  extensions: [persist()],
})
export const tasks = new Collection({
  schema: taskRecordSchema,
  extensions: [persist()],
})
export const roles = new Collection({
  schema: roleRecordSchema,
  extensions: [persist()],
})

/**
 * Pending and consumed Reset tokens (ADR-0024). Persisted so a link opened in
 * another tab still resolves, and cleared by `resetDb()` so test cases do not
 * leak into one another.
 */
export const resetTokens = new Collection({
  schema: resetTokenRecordSchema,
  extensions: [persist()],
})

/**
 * Page definitions (ADR-0028); seeded idempotently below. Deliberately not
 * persisted: Page changes are not durable in development, so the mock reseeds
 * these on reload instead of hydrating stale definitions from localStorage.
 */
export const pages = new Collection({
  schema: storedPageDefinitionSchema,
})

// A record as stored by @msw/data: the schema shape plus internal symbol keys.
export type UserEntity = Awaited<ReturnType<typeof users.create>>
export type TaskEntity = Awaited<ReturnType<typeof tasks.create>>
export type RoleEntity = Awaited<ReturnType<typeof roles.create>>
export type ResetTokenEntity = Awaited<ReturnType<typeof resetTokens.create>>
export type PageEntity = Awaited<ReturnType<typeof pages.create>>

function nowIso(): string {
  return new Date().toISOString()
}

const titleSeeds = [
  "Draft the release notes",
  "Review the login flow",
  "Fix the table pagination",
  "Refactor the auth provider",
  "Write unit tests for search",
  "Document the API contract",
  "Design the empty state",
  "Ship the onboarding flow",
  "Update the color palette",
  "Investigate the flaky test",
  "Optimize the list rendering",
  "Add sorting to the table",
  "Polish the search suggestions",
  "Handle due-date formatting",
  "Audit the access-control matrix",
] as const

const statusCycle: TaskStatus[] = ["todo", "in-progress", "done", "blocked"]
const priorityCycle: (TaskPriority | null)[] = ["low", "medium", "high", null]

function seedDueDate(index: number): string | null {
  if (index % 3 === 0) return null
  // Noon UTC keeps the seeded instant inside the same calendar day in the
  // timezones the tests and demos use.
  return new Date(Date.UTC(2026, 0, 1 + index, 12, 0, 0)).toISOString()
}

/**
 * Ensures the three demo Users exist without touching any registered users.
 * Seeded rows store the Role id array rather than the legacy scalar so the
 * seed exercises the Role-set read path.
 */
export async function ensureSeedUsers(): Promise<void> {
  if (!users.findFirst((query) => query.where({ id: "usr_admin" }))) {
    await users.create({
      id: "usr_admin",
      name: "John Doe Admin",
      email: "admin@example.com",
      roleIds: [ADMIN_ROLE_ID],
      password: "adminpass",
      createdAt: nowIso(),
    })
  }
  if (!users.findFirst((query) => query.where({ id: "usr_member" }))) {
    await users.create({
      id: "usr_member",
      name: "Alice Member",
      email: "member@example.com",
      roleIds: [MEMBER_ROLE_ID],
      password: "memberpass",
      createdAt: nowIso(),
    })
  }
  if (!users.findFirst((query) => query.where({ id: "usr_bob" }))) {
    await users.create({
      id: "usr_bob",
      name: "Bob Multi",
      email: "bob@example.com",
      roleIds: [MEMBER_ROLE_ID, "rol_manager"],
      password: "bobpass",
      createdAt: nowIso(),
    })
  }
}

/**
 * Deterministic timestamp for the Nth demo Role. A fixed epoch is used instead
 * of `nowIso()` so the seed is stable across reloads and test runs.
 */
function demoSeedTimestamp(index: number): string {
  return new Date(Date.UTC(2026, 0, 1 + index, 9, 0, 0)).toISOString()
}

/**
 * The Role seed: the two System Roles plus six demo Roles, for eight total.
 * Demo Roles have no Users and carry deterministic timestamps so filter and
 * sort behavior is reproducible.
 */
export function roleSeeds(): RoleRecord[] {
  const systemRoles: RoleRecord[] = [
    {
      id: ADMIN_ROLE_ID,
      title: "Administrator",
      description: "Full access to every resource.",
      status: "active",
      createdAt: "2025-12-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z",
    },
    {
      id: MEMBER_ROLE_ID,
      title: "Member",
      description: "Read-only access to the dashboard.",
      status: "active",
      createdAt: "2025-12-02T00:00:00.000Z",
      updatedAt: "2026-06-02T00:00:00.000Z",
    },
  ]

  const demoRoles: RoleRecord[] = [
    {
      id: "rol_manager",
      title: "Manager",
      description: "Oversees team delivery and approves work.",
      status: "active",
      createdAt: demoSeedTimestamp(4),
      updatedAt: demoSeedTimestamp(10),
    },
    {
      id: "rol_leader",
      title: "Leader",
      description: "Coordinates projects and guides the team.",
      status: "active",
      createdAt: demoSeedTimestamp(5),
      updatedAt: demoSeedTimestamp(11),
    },
    {
      id: "rol_developer",
      title: "Developer",
      description: "Builds and maintains the product code.",
      status: "active",
      createdAt: demoSeedTimestamp(6),
      updatedAt: demoSeedTimestamp(12),
    },
    {
      id: "rol_designer",
      title: "Designer",
      description: "Shapes the product visual and interaction design.",
      status: "active",
      createdAt: demoSeedTimestamp(7),
      updatedAt: demoSeedTimestamp(13),
    },
    {
      id: "rol_tester",
      title: "Tester",
      description: "Verifies features and guards against regressions.",
      status: "active",
      createdAt: demoSeedTimestamp(7),
      updatedAt: demoSeedTimestamp(13),
    },
    {
      id: "rol_writer",
      title: "Writer",
      description: "Produces documentation and user-facing content.",
      status: "inactive",
      createdAt: demoSeedTimestamp(7),
      updatedAt: demoSeedTimestamp(13),
    },
  ]

  return [...systemRoles, ...demoRoles]
}

/** Ensures the Role seed exists without touching any other Roles. */
export async function ensureSeedRoles(): Promise<void> {
  for (const seed of roleSeeds()) {
    if (!roles.findFirst((query) => query.where({ id: seed.id }))) {
      await roles.create(seed)
    }
  }
}

/** Deterministic seed instant so Page seeds are stable across runs. */
const PAGE_SEED_TIMESTAMP = "2026-06-01T00:00:00.000Z"

/**
 * The five Page definition seeds (ADR-0028). All start published and Dashboard
 * is the Home Page. Dashboard and Tasks are Custom Pages; Users, Roles, and
 * Settings are System Pages. Dashboard, Tasks, and Settings start public; Users
 * and Roles start private with a View permission for the Member Role. The
 * Administrator System Role is the Page admin of all five; see the
 * Administrator round-trip note in the design for why it is stored despite
 * Administrators being implicit everywhere.
 */
export function pageSeeds(): StoredPageDefinition[] {
  const admin = [{ type: "role", id: ADMIN_ROLE_ID }] as const
  const memberView = [
    { type: "role", id: MEMBER_ROLE_ID, level: "view" },
  ] as const

  const seeds: StoredPageDefinition[] = [
    {
      id: "dashboard",
      system: false,
      status: "published",
      title: { en: "Dashboard", vi: "Bảng điều khiển" },
      description: { en: "A summary of Task activity and progress." },
      icon: "layout-dashboard",
      section: null,
      order: 0,
      isHome: true,
      accessMode: "public",
      admins: [...admin],
      permissions: [],
      createdAt: PAGE_SEED_TIMESTAMP,
      updatedAt: PAGE_SEED_TIMESTAMP,
      createdBy: null,
      updatedBy: null,
    },
    {
      id: "tasks",
      system: false,
      status: "published",
      title: { en: "Tasks", vi: "Công việc" },
      description: { en: "Track and manage the work in progress." },
      icon: "clipboard-list",
      section: "manage",
      order: 1,
      isHome: false,
      accessMode: "public",
      admins: [...admin],
      permissions: [],
      createdAt: PAGE_SEED_TIMESTAMP,
      updatedAt: PAGE_SEED_TIMESTAMP,
      createdBy: null,
      updatedBy: null,
    },
    {
      id: "users",
      system: true,
      status: "published",
      title: { en: "Users", vi: "Người dùng" },
      description: { en: "Manage the people who can sign in." },
      icon: "users",
      section: "manage",
      order: 2,
      isHome: false,
      accessMode: "private",
      admins: [...admin],
      permissions: [...memberView],
      createdAt: PAGE_SEED_TIMESTAMP,
      updatedAt: PAGE_SEED_TIMESTAMP,
      createdBy: null,
      updatedBy: null,
    },
    {
      id: "roles",
      system: true,
      status: "published",
      title: { en: "Roles", vi: "Vai trò" },
      description: { en: "Group access a User can hold." },
      icon: "shield",
      section: "manage",
      order: 3,
      isHome: false,
      accessMode: "private",
      admins: [...admin],
      permissions: [...memberView],
      createdAt: PAGE_SEED_TIMESTAMP,
      updatedAt: PAGE_SEED_TIMESTAMP,
      createdBy: null,
      updatedBy: null,
    },
    {
      id: "settings",
      system: true,
      status: "published",
      title: { en: "Settings", vi: "Cài đặt" },
      description: { en: "Configure application preferences." },
      icon: "settings",
      section: "preferences",
      order: 4,
      isHome: false,
      accessMode: "public",
      admins: [...admin],
      permissions: [],
      createdAt: PAGE_SEED_TIMESTAMP,
      updatedAt: PAGE_SEED_TIMESTAMP,
      createdBy: null,
      updatedBy: null,
    },
  ]

  return seeds
}

/** Ensures the Page seeds exist without overwriting any stored Page definition. */
export async function ensureSeedPages(): Promise<void> {
  for (const seed of pageSeeds()) {
    if (!pages.findFirst((query) => query.where({ id: seed.id }))) {
      await pages.create(seed)
    }
  }
}

/** Seeds users and a large Task set (assumes an empty store; call after clear). */
export async function seedDb(): Promise<void> {
  await ensureSeedUsers()
  await ensureSeedRoles()
  await ensureSeedPages()

  // The first two tasks are kept stable (ids, assignees, titles) because the
  // smoke tests reference them directly.
  await tasks.create({
    id: "tsk_001",
    title: "Author the OpenAPI contract",
    description: "Single source of truth for the API.",
    status: "done",
    priority: "high",
    assigneeId: "usr_admin",
    dueDate: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  })
  await tasks.create({
    id: "tsk_002",
    title: "Build the MSW mock",
    description: null,
    status: "in-progress",
    priority: "medium",
    assigneeId: "usr_member",
    dueDate: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  })

  const extraTasks = 148
  for (let i = 0; i < extraTasks; i++) {
    const num = i + 3
    const timestamp = nowIso()
    await tasks.create({
      id: `tsk_${String(num).padStart(3, "0")}`,
      title: `${titleSeeds[i % titleSeeds.length]!} #${num}`,
      description: i % 2 === 0 ? `Description for task #${num}` : null,
      status: statusCycle[i % statusCycle.length]!,
      priority: priorityCycle[i % priorityCycle.length] ?? null,
      assigneeId: i % 5 === 0 ? null : i % 2 === 0 ? "usr_admin" : "usr_member",
      dueDate: seedDueDate(i),
      createdAt: timestamp,
      updatedAt: timestamp,
    })
  }
}

/** Clears and re-seeds the store. Safe to call repeatedly. */
export async function resetDb(): Promise<void> {
  users.clear()
  resetTokens.clear()
  tasks.clear()
  roles.clear()
  pages.clear()
  await seedDb()
}
