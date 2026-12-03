# 0007 · Tables, filters, and the URL

**Win for this lesson:** read a table feature and predict (a) the request it
sends, (b) the URL it writes, and (c) where to add a column or filter.

## Three tables, one shell

| Screen   | Why it exists   | What it demonstrates                                                 |
| -------- | --------------- | -------------------------------------------------------------------- |
| `/users` | Minimal example | One Role filter, no selection, admin-only columns                    |
| `/roles` | CRUD example    | Create/edit, selection, bulk actions, System Role rules              |
| `/tasks` | Fullest example | Five filters, selection with row predicate, bulk edit, import/export |

All three use the same shared core:
[`useTableShell`](../../../packages/shared-lib/src/hooks/use-table-shell.ts) and
[`TableShellView`](../../../packages/shared-lib/src/components/table-shell-view.tsx).
The feature keeps what is domain-specific: columns, filter bar, bulk bar,
overlays, copy, widths, access gating.

## What `useTableShell` owns

It composes Refine's `useTable` — it does **not** reimplement fetching,
sorting, filtering, or pagination. It adds the glue that was duplicated across
features ([ADR-0015](../../adr/0015-refine-package-hooks-table-template.md)):

1. seed table state from the flat URL on mount,
2. wire `useTable` (`syncWithLocation: false`, server pagination),
3. mirror table state back into the URL with `replace`,
4. page-scoped row selection and its reset,
5. `page` / `pageSize` / `pageCount` / `total`,
6. stable `goToPage`, `changePageSize`, `changeFilters` handlers.

Typical call:

```tsx
const { reactTable, refineCore, filters, tableQuery, page, pageSize,
        pageCount, total, stateKey, selectedRows, clearSelection,
        goToPage, changePageSize, changeFilters } =
  useTableShell<TaskRecord>({
    resource: "tasks",
    parseUrl: parseTasksUrlState,       // module-level
    buildUrl: buildTasksSearchParams,   // module-level
    columns,                            // useMemo
    getRowId: (task) => task.id,
    enableRowSelection: (row) => canModifyTask(row.original, currentUser),
  })
```

The hook returns `refineCore` and `reactTable` unchanged, so no Refine option is
hidden. If you need something the shell does not expose, reach through them
before writing a new hook.

## The stability contract (the one trap)

`parseUrl`, `buildUrl`, and `columns` must keep the **same identity** across
renders.

- Define `parseUrl` and `buildUrl` at module level.
- Wrap `columns` in `useMemo`, with every value it closes over in the deps.

Why: the URL-seed memo and the mirror effect depend on them. A fresh function or
array each render re-runs those effects, which can rewrite the URL and reset a
page restored from a deep link. This is the most common table bug in the repo.

## The flat URL adapter

Refine's built-in `syncWithLocation` writes bracket keys (`filters[0][value]`)
and does not encode values, so a search containing `&` or `#` corrupts the URL
([ADR-0016](../../adr/0016-roles-table-flat-url-params.md)). The repo replaced it
with a two-way adapter
([`createTableUrlAdapter`](../../../packages/shared-lib/src/hooks/url-table-state.ts)).

A feature declares **descriptors**, not parsing code:

```ts
const adapter = createTableUrlAdapter({
  defaultSortField: "title",
  sortableFields: ["title", "status", "priority", "dueDate"],
  ownedParams: ["q", "status", "priority", "assignee",
                "dueFrom", "dueTo", "sort", "order", "page", "pageSize"],
  filters: [
    { kind: "text",      param: "q",        field: "q",          … },
    { kind: "enumMulti", param: "status",   field: "status",     values: … },
    { kind: "enumMulti", param: "assignee", field: "assigneeId", … },
    { kind: "dateRange", fromParam: "dueFrom", toParam: "dueTo",
      field: "dueDate", … },
  ],
})
```

Supported descriptor kinds:

| Kind        | URL shape                              | Refine filter                                                            |
| ----------- | -------------------------------------- | ------------------------------------------------------------------------ |
| `text`      | `?q=auth`                              | `{ operator: "contains" }`                                               |
| `enumMulti` | `?status=todo,done`                    | one value → `eq`; many → `in`                                            |
| `dateRange` | `?dueFrom=2026-01-01&dueTo=2026-01-31` | `gte` start-of-local-day UTC instant; `lte` end-of-local-day UTC instant |

Behaviour worth remembering:

- **Defaults are omitted.** A pristine table has an empty query string.
- **Values are validated.** Unknown sort fields, non-positive pages, unknown enum
  values, and invalid dates fall back or are dropped.
- **Owned params only.** Other query parameters are preserved.
- **Legacy keys are dropped** on the first write, so old deep links migrate.
- **Writes use `replace`**, so typing a filter does not fill browser history.
- **Dates are local days in the URL**, converted to UTC instants for the API
  ([ADR-0007](../../adr/0007-due-date-utc-instant.md)). This is why the date
  helpers live in `date-utils`.

Multi-value semantics ([ADR-0008](../../adr/0008-multi-value-table-filters.md)):
values within one field are OR-ed; different fields are AND-ed. The API
implements the same rule.

## Selection is page-scoped

`selectedRows` is the selected rows **on the current page**, in render order.
Selection is cleared whenever the list request changes — filters, sorters, page,
or page size. The shell does this in two places:

- each handler clears explicitly (`goToPage`, `changePageSize`,
  `changeFilters`),
- a state-signature effect catches external changes (shared URL, browser back).

The same signature is exposed as `stateKey`, so the table body resets scroll
exactly when the list request changes — never on selection or a refetch.

The selection **gate** is not in the bulk hook. `enableRowSelection` decides
which rows are selectable (`canModifyTask` for Tasks, always true for Roles).
The bulk lifecycle only ever sees rows the user may act on.

## What the table renders

`TableShellView` owns the five states so every table looks the same:

```
loading → skeleton (column widths + row count)
error   → ErrorPanel with retry
empty   → EmptyList, with different copy for "no data" vs "no match"
data    → TableGrid (fitted to viewport, virtualized body)
always  → TablePagination
```

Features supply `errorTitle`, `errorDescription` (usually
`describeError(tableQuery.error)`), retry labels, empty copy, and the pagination
summary string.

Columns include a size from a `column-widths.ts` file. Widths are part of the
design: they make the fitted table stable while rows load and prevent layout
jumps. Add a column by adding its width there and a `ColumnDef` in the memo.

## The request underneath

`simple-rest` sends `_start`/`_end` for pagination, `_sort`/`_order` for sort,
and the field filters (`q`, `status=…`, `dueDate_gte=…`). Responses carry
`x-total-count`. The mock's list handlers implement all of it; the contract
documents it ([API surface](../reference/api-surface.md)).

## Your win

Given this sequence on `/tasks`:

1. open the page,
2. type `auth` in search,
3. select status `todo` and `done`,
4. sort by due date descending,
5. go to page 2,

predict the URL:

```text
/tasks?q=auth&status=todo%2Cdone&sort=dueDate&order=desc&page=2
```

(`%2C` is the encoded comma; the order of params is the descriptor order.)

And you should know where to add a new filter:

1. add a descriptor in `tasks/utils/url-state.ts`,
2. add it to `ownedParams`,
3. render a control in `tasks-filter-bar.tsx` that calls `changeFilters`,
4. add the chip copy in both translations,
5. ensure the API handler understands the new field.

## Primary source

[ADR-0016: Flat URL params](../../adr/0016-roles-table-flat-url-params.md) and
[TanStack Table: Column definitions](https://tanstack.com/table/latest/docs/framework/react/guide/column-defs).
Then read `use-table-shell.ts` and `url-table-state.ts` — together they are the
table subsystem.

**Next:** [0008 · Bulk writes, overlays, and live updates](0008-bulk-writes-overlays-and-live-updates.md)
· **Reference:** [Patterns](../reference/patterns.md)

---

_Ask your teacher (the agent) to trace any table interaction with you._
