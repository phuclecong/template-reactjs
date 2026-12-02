import type { PageSubjectType } from "@workspace/api/page-access"
import { ADMIN_ROLE_ID } from "@workspace/api/policy"

/** The seeded Administrator Role entry is the immutable owner of the Page. */
export function isAdministratorRoleEntry(subject: {
  type: PageSubjectType
  id: string
}): boolean {
  return subject.type === "role" && subject.id === ADMIN_ROLE_ID
}
