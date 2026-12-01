import type { AccessControlProvider } from "@refinedev/core"
import { isAdministratorRoles } from "@workspace/api/policy"
import type { PageId } from "@workspace/api/page-access"
import { roleIdsOf } from "@/utils/role-titles"
import { ensureAuthUser } from "./auth-provider"
import { getPageAccess } from "./page-access-store"

/**
 * Refine accessControlProvider (ADR-0002, ADR-0027). An Administrator has full
 * access. Every other caller is resolved against the shared Page access
 * snapshot: each resource/action pair maps to a Page and a View or Edit level,
 * and the provider answers from the caller's effective access on that Page. It
 * reports "cannot" while the snapshot is loading (fail closed), for unknown
 * resources, and for unauthenticated callers. Finer-grained ownership (a member
 * editing only their own task) is enforced by the API, not re-implemented here.
 */

/** The Page each resource belongs to (the `pages` resource is Administrator-only). */
const RESOURCE_PAGE: Record<string, PageId> = {
  users: "users",
  roles: "roles",
  tasks: "tasks",
  dashboard: "dashboard",
}

/** The enforcement mapping from the spec: resource/action → Page + level. */
const RESOURCE_ACTION_LEVEL: Record<string, Record<string, "view" | "edit">> = {
  users: { list: "view", edit: "edit", delete: "edit", update: "edit" },
  roles: {
    list: "view",
    show: "view",
    create: "edit",
    edit: "edit",
    delete: "edit",
    update: "edit",
    bulk: "edit",
  },
  tasks: {
    list: "view",
    show: "view",
    export: "view",
    create: "edit",
    edit: "edit",
    delete: "edit",
    update: "edit",
    bulk: "edit",
    import: "edit",
  },
  dashboard: { list: "view", show: "view" },
}

export const accessControlProvider: AccessControlProvider = {
  can: async ({ resource, action }) => {
    const user = await ensureAuthUser()
    if (!user) return { can: false }
    if (isAdministratorRoles(roleIdsOf(user.roles))) {
      return { can: true }
    }
    if (!resource || resource === "pages") return { can: false }

    const pageId = RESOURCE_PAGE[resource]
    if (!pageId || !action) return { can: false }

    const level = RESOURCE_ACTION_LEVEL[resource]?.[action]
    if (!level) return { can: false }

    const access = getPageAccess(pageId)
    if (!access) return { can: false }
    return { can: level === "view" ? access.view : access.edit }
  },
}
