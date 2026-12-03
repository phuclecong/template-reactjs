# Code patterns you will copy

Small, correct starting points. Every snippet is derived from current code;
follow the linked file for the full version.

## Read a list in a page

```tsx
import { useList } from "@refinedev/core"

const usersQuery = useList<UserOption>({
  resource: "users",
  pagination: { pageSize: 100 },
})
const users = usersQuery.result.data ?? []
```

Source: [`use-task-rows.ts`](../../../apps/web/src/pages/tasks/hooks/use-task-rows.ts).

## A table feature (the standard shape)

```tsx
const { reactTable, filters, tableQuery, page, pageSize, pageCount, total,
        stateKey, selectedRows, clearSelection, goToPage, changePageSize,
        changeFilters } = useTableShell<TaskRecord>({
  resource: "tasks",
  parseUrl: parseTasksUrlState,      // module-level, stable
  buildUrl: buildTasksSearchParams,  // module-level, stable
  columns,                           // wrap in useMemo
  getRowId: (task) => task.id,
  enableRowSelection: (row) => canModifyTask(row.original, currentUser),
})

<TableShellView
  table={reactTable}
  scrollResetKey={stateKey}
  isLoading={tableQuery.isLoading}
  isError={tableQuery.isError}
  onRetry={() => void tableQuery.refetch()}
  pagination={{ page, pageSize, pageCount,
                summary: t("tasks.total", { total }),
                onPageChange: goToPage,
                onPageSizeChange: changePageSize }}
/>
```

**Stability contract:** `parseUrl`, `buildUrl`, and `columns` must keep the same
identity across renders, or the URL mirror resets a restored page. Define the
first two at module level and `useMemo` the columns.

Source: [`tasks-table.tsx`](../../../apps/web/src/pages/tasks/components/tasks-table.tsx),
[`use-table-shell.ts`](../../../packages/shared-lib/src/hooks/use-table-shell.ts).

## Describe a table's URL state

```ts
const adapter = createTableUrlAdapter({
  defaultSortField: "title",
  defaultSortOrder: "asc",
  sortableFields: ["title", "status", "priority", "dueDate"],
  ownedParams: ["q", "status", "sort", "order", "page", "pageSize"],
  filters: TASK_FILTER_DESCRIPTORS,
})

export const parseTasksUrlState = (p: URLSearchParams) => adapter.parse(p)
export const buildTasksSearchParams = (s: TableUrlState, p: URLSearchParams) =>
  adapter.build(s, p)
```

Source: [`tasks/utils/url-state.ts`](../../../apps/web/src/pages/tasks/utils/url-state.ts).

## A custom write + invalidation

```tsx
const { mutate } = useCustomMutation<Response, HttpError, Body>({})
const invalidate = useInvalidate()

mutate(
  {
    url: `${apiUrl}/tasks/bulk`,
    method: "patch",
    values: { ids, status: "done" },
    successNotification: { message: t("tasks.bulk.updated"), type: "success" },
    errorNotification: (error) => ({
      message: t("tasks.bulk.failed"),
      description: describeError(error),
      type: "error",
    }),
  },
  { onSuccess: () => void invalidate({ resource: "tasks", invalidates: ["list"] }) }
)
```

`useCustomMutation` does not invalidate on its own. Source:
[`use-bulk-actions.ts`](../../../packages/shared-lib/src/hooks/use-bulk-actions.ts).

## A shared bulk-action config

```ts
useBulkActions<TaskRecord, TaskPatch>({
  selected: selectedRows,              // already gated by useTableShell
  resource: "tasks",
  event: "task.bulk_action",
  keyPrefix: "tasks.bulk",
  reasons: ["not_found", "forbidden"],
  track,
  describeError,
  onDone: clearSelection,
  update: { url: `${apiUrl}/tasks/bulk` },          // defaults: PATCH { ids, ...patch }
})
```

Source: [`use-task-bulk-actions.ts`](../../../apps/web/src/pages/tasks/hooks/use-task-bulk-actions.ts),
[ADR-0019](../../adr/0019-shared-bulk-action-lifecycle.md).

## A mock endpoint

```ts
http.post("*/api/things/:id/action", async ({ request, params }) => {
  const actor = getAuthUser(request)
  if (!actor) return fail("unauthorized", "Authentication required.", 401)
  const body = await readJson(request)
  if (!body) return fail("invalid_request", "A JSON body is required.", 400)
  // ... validate every input before the first write ...
  return ok({ done: true })
})
```

Register it in the `dataHandlers` array. Source:
[`data-handlers.ts`](../../../packages/api/src/data-handlers.ts).

## Contract → types

```bash
# 1. edit packages/api/openapi.yaml
pnpm --filter @workspace/api generate:types
# 2. import generated types
```

```ts
import type { components } from "@workspace/api/contract"
type ForgotPasswordRequest = components["schemas"]["ForgotPasswordRequest"]
```

Source: [`auth-provider.ts`](../../../apps/web/src/providers/auth-provider.ts).

## Add a translation

```ts
// en.ts — the source of truth
export const en = { tasks: { new: "New task" } } as const
export type Translation = typeof en

// vi.ts — must satisfy every key
export const vi: Translation = { tasks: { new: "Tác vụ mới" } }
```

Missing keys fail typecheck.

## Read an API error

```ts
import { describeError, errorCode } from "@/utils/http-error"

errorCode(error)      // stable machine code, e.g. "last_administrator"
describeError(error)  // user-safe description for a toast
```

Source: [`http-error.ts`](../../../apps/web/src/utils/http-error.ts).

## Expose a new page

1. Create `pages/<feature>/index.tsx` exporting `XView`.
2. Create `routes/<feature>.tsx` exporting `XPage` (a thin wrapper).
3. Add the dynamic import to `routes/route-loaders.ts`.
4. Add the `<Route>` under `ProtectedRoute`/`AppShellLayout` in `App.tsx` with
   the matching skeleton.
5. Add the nav item in `components/app-sidebar.tsx` and breadcrumb label in
   `components/app-shell.tsx`.
6. Add both translations.
