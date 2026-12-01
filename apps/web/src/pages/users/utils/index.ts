import type { RoleSummary, UserRecord } from "@workspace/api/schemas"

import type { SessionUser } from "@/providers/auth-provider"

/**
 * The identity the tables read from the auth provider. It is the session
 * identity subset: Users hold a Role set, so gating derives from every held
 * Role id rather than a scalar.
 */
export type CurrentUser = Pick<SessionUser, "id" | "roles">

/**
 * A User response row. The stored password and Google subject never appear in a
 * response, and the legacy scalar Role projection is no longer read: the table
 * renders the Role set carried by `roles` instead.
 */
export type UserRow = Omit<
  UserRecord,
  "password" | "googleSub" | "roleId" | "roleIds"
> & {
  /** Every Role the User holds, sorted by title by the API. */
  roles: RoleSummary[]
}
