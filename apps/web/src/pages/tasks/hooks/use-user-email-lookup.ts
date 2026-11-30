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
 *
 * **Why not a Refine hook?** The lookup must walk every page of a second
 * resource on demand and then hand `useExport`'s synchronous `mapData` a
 * complete map. `useList` binds one query to one page: walking to completion
 * would mean driving pagination through re-renders and racing the export, and
 * no Refine hook offers an imperative paginate-to-completion read. Per
 * AGENTS.md this is the narrow case no Refine hook covers, so the hook uses
 * the same `getList` primitive `useList` composes. Export itself still uses
 * `useExport`.
 *
 * It deliberately bypasses TanStack's query cache: the walk runs on a button
 * click and is consumed synchronously by `mapData`. The table's users query is
 * also capped at 100 and typed id+name without emails, so seeding from it
 * would not remove the walk for the remaining pages. The resulting map lives
 * in a ref so the resolver stays synchronous once `loadAll` settles.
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
