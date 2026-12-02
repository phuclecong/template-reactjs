# `@workspace/shared-lib` — shared app infrastructure

Reusable, framework-coupled modules that are not part of the design system.
They know nothing about Tasks, Users, or the dashboard and must never import
from `apps/web`. That does **not** make the whole package framework-neutral: the
table shell is coupled to React Router. `useTableShell` owns `useSearchParams`,
`useNavigate`, and `useLocation` to seed and mirror the flat URL state
(ADR-0016), so it only works inside a React Router app. The URL/filter
utilities and the presentational components remain framework-agnostic.

Two modules in `hooks` deliberately encode shared API contract knowledge so
features cannot redeclare it:

- `useEnums` mirrors the contract's closed value sets and their app translation
  key prefixes.
- `useBulkActions` owns the bulk write envelope: an update defaults to
  `{ ids, ...patch }`, a delete defaults to `{ ids }`, and a response is
  `{ updated | deleted, failed }`. Those defaults are the ticket #89
  parameterization contract; a feature overrides `values` and `method` only
  when its endpoint differs.

Everything else stays injected: `useBulkActions` takes `track` and
`describeError` as callbacks, so analytics and HTTP-error formatting keep their
app dependencies.

## Modules

| Module       | Import                             | What it is                                                                                                                                                                                                                                                                                                                                                   |
| ------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `components` | `@workspace/shared-lib/components` | `TableShellView` (the loading/error/empty/grid/pagination states), `TablePageLayout`, `createSelectionColumn`, `ComboboxFilter` (with its `FilterOption` type), `DateRangeFilter`, `FilterBar`, the presentational `EmptyList` and `ErrorPanel` list states, the shared `TableGrid` / `TablePagination` / `TableSkeleton` rendering, and `DEFAULT_PAGE_SIZE` |
| `hooks`      | `@workspace/shared-lib/hooks`      | `useTableShell` (the shared Refine table core), `createTableUrlAdapter` for flat URL ↔ Refine table state, `useEnums()` translated enum choices derived from the API contract, `useDialog` dialog state, `useBulkActions` (the shared bulk-action write lifecycle), `useClearIntent` (explicit-clear form intent)                                            |
| `utils`      | `@workspace/shared-lib/utils`      | Small shared utilities (`debounce`, `parseFilterValues` / `joinFilterValues`, `paginationEdgeProps`, descriptor-driven `fromCrud` / `toCrud` / `deriveChips` / `filterValueLabels` / `dateRangeText` / `clear`)                                                                                                                                              |

## The boundary rule

`packages/shared-lib` must stay free of domain knowledge: it **must not import
from `apps/web`**. This is enforced by `no-restricted-imports` in
`packages/shared-lib/eslint.config.js`. Domain-specific code (Tasks, Users)
lives in `apps/web`; presentational primitives live in `packages/ui`.

## Layout

| Directory         | What lives there                                                                                                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/components/` | Reusable React components (`TableShellView`, `TablePageLayout`, `FilterBar`, `createSelectionColumn`, `TableGrid`, `TablePagination`, `TableSkeleton`, `DateRangeFilter`, `EmptyList`, `ErrorPanel`) |
| `src/hooks/`      | Reusable React hooks (`useTableShell`, `createTableUrlAdapter`, `useEnums`, `useDialog`, `useBulkActions`, `useClearIntent`)                                                                         |
| `src/utils/`      | Framework-agnostic utilities (`debounce`, filter conversion)                                                                                                                                         |

Each directory exposes its public API through an `index.ts`, paired with a
matching entry in `package.json` `exports` (e.g.
`"./hooks": "./src/hooks/index.ts"`).
