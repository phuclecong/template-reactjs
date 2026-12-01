import type { UserRecord } from "@workspace/api/schemas"

/** The identity the user table reads from the auth provider. */
export type CurrentUser = Pick<UserRecord, "id" | "roleId">

/**
 * A User response, including the Role summary embedded by the API. The stored
 * password and Google subject never appear in a response, so both are omitted.
 */
export type UserRow = Omit<UserRecord, "password" | "googleSub"> & {
  role: {
    id: string
    title: string
    status: "active" | "inactive"
  }
}
