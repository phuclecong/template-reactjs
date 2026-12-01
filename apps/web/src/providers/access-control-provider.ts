import type { AccessControlProvider } from "@refinedev/core"
import { isAdministratorRoles } from "@workspace/api/policy"
import { roleIdsOf } from "@/utils/role-titles"
import { ensureAuthUser } from "./auth-provider"

/**
 * Refine accessControlProvider (ADR-0002): holding the Administrator System
 * Role grants full access; every other Role is member-equivalent. A member may
 * list users but cannot change roles or delete users, may export Tasks, but
 * cannot import them (the endpoint independently returns 403), and otherwise
 * acts on their own tasks. Finer-grained ownership (a member editing only their
 * own task) is enforced by the API, not re-implemented here — this provider
 * gates whole actions per resource.
 */
export const accessControlProvider: AccessControlProvider = {
  can: async ({ resource, action }) => {
    const user = await ensureAuthUser()
    if (!user) return { can: false }
    if (isAdministratorRoles(roleIdsOf(user.roles))) {
      return { can: true }
    }
    if (resource === "users" || resource === "roles") {
      return { can: action === "list" }
    }
    if (resource === "tasks" && action === "import") {
      return { can: false }
    }
    return { can: true }
  },
}
