import { useCallback, useRef } from "react"
import { useDataProvider } from "@refinedev/core"
import type { UserRecord } from "@workspace/api/schemas"

/**
 * Users fetched per `getList` call. The lookup walks every page, so this is a
 * request-size knob, not a ceiling.
 */
const USERS_PAGE_SIZE = 100

/**
 * The Users directory Export resolves Assignees against. It is deliberately
 * separate from the Tasks table's `useTaskRows` lookup: that query is capped
 * and typed id+name only, while Export needs emails for every User. The
 * directory is fetched on demand (not on mount) and paginated to completion,
 * so an Assignee outside the table's page still exports an email. A missing id
 * — a Task pointing at a deleted User — resolves to an empty string.
 */
export function useUserEmailLookup() {
  const dataProvider = useDataProvider()
  // A ref keeps the resolver synchronous for `useExport`'s `mapData`, which
  // runs after `loadAll` settles but before any state re-render.
  const emailsRef = useRef<Map<string, string>>(new Map())

  const loadAll = useCallback(async (): Promise<Map<string, string>> => {
    const { getList } = dataProvider()
    const emails = new Map<string, string>()
    let currentPage = 1

    for (;;) {
      const { data, total } = await getList<UserRecord>({
        resource: "users",
        pagination: {
          currentPage,
          pageSize: USERS_PAGE_SIZE,
          mode: "server",
        },
      })

      for (const user of data) emails.set(user.id, user.email)

      // Stop when the server reports the directory exhausted, or when a page
      // comes back empty (a defensive guard against a stale total).
      if (data.length === 0 || emails.size >= total) break
      currentPage += 1
    }

    emailsRef.current = emails
    return emails
  }, [dataProvider])

  const resolveEmail = useCallback(
    (userId: string | null | undefined): string =>
      userId ? (emailsRef.current.get(userId) ?? "") : "",
    []
  )

  return { loadAll, resolveEmail }
}
