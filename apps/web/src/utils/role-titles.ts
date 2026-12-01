/**
 * Small helpers for a User's Role set, shared by the shell, the profile, and
 * authorization checks. Callers pass the summaries from the session or the
 * API; sorting defensively keeps display stable regardless of source order.
 */

/** The held Roles' titles, sorted and comma-joined for display. */
export function formatRoleTitles(roles: readonly { title: string }[]): string {
  return roles
    .map((role) => role.title)
    .sort()
    .join(", ")
}

/** The held Roles' ids, in held order, for authorization checks. */
export function roleIdsOf(roles: readonly { id: string }[]): string[] {
  return roles.map((role) => role.id)
}
