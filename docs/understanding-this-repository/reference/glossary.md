# Glossary (course edition)

The root [`GLOSSARY.md`](../../../GLOSSARY.md) is the project's canonical
vocabulary; use its words. This page adds the **technical** terms a newcomer
meets in the code.

## Project language (from the root glossary)

| Term                   | One-line meaning                                                                  |
| ---------------------- | --------------------------------------------------------------------------------- |
| **App shell**          | Persistent frame around authenticated pages: sidebar, breadcrumb, content outlet. |
| **Task / User / Role** | The demo entities. A User holds a non-empty **Role set**.                         |
| **Role set**           | All Roles a User holds; access is the union, no hierarchy.                        |
| **Administrator**      | A User whose Role set contains the `admin` System Role.                           |
| **Bulk action**        | One user action applied to many records.                                          |
| **Live event**         | Server → client "a Task changed" notification, ids only.                          |
| **Business event**     | A domain action recorded for product analytics, not audit.                        |
| **Import preview**     | Classification of CSV rows before any write.                                      |
| **Row failure**        | A CSV row that could not be applied; others still apply.                          |

## Stack terms

| Term                                  | What it means here                                                                                                                                                                  |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Monorepo / workspace**              | One Git repo with several packages linked by pnpm. `pnpm-workspace.yaml` lists `apps/*` and `packages/*`.                                                                           |
| **Turborepo**                         | Task runner that understands the package graph. `turbo build` builds dependencies first and caches outputs.                                                                         |
| **Refine**                            | A React framework for admin/data apps. It owns cross-cutting providers and data hooks; it is _not_ the router or the UI kit.                                                        |
| **Provider**                          | A pluggable object Refine calls for a concern: `dataProvider`, `authProvider`, `accessControlProvider`, `liveProvider`, `notificationProvider`, `i18nProvider`, `auditLogProvider`. |
| **Resource**                          | A Refine name for an API collection, e.g. `"tasks"`, `"users"`. Passed to hooks like `useList({ resource: "tasks" })`.                                                              |
| **`useTable`**                        | `@refinedev/react-table` hook combining Refine fetching/filtering with a TanStack Table instance.                                                                                   |
| **`useList`**                         | Refine hook for a plain list query (no table state).                                                                                                                                |
| **`useCustom` / `useCustomMutation`** | Refine hooks for endpoints that do not fit CRUD (summary, bulk, import).                                                                                                            |
| **`useInvalidate`**                   | Refine hook that marks a resource's cached queries stale.                                                                                                                           |
| **MSW**                               | Mock Service Worker: intercepts `fetch` in the browser (and Node tests) and answers with handlers.                                                                                  |
| **`@msw/data`**                       | The in-memory collections behind the mock; seeded and persisted to `localStorage`.                                                                                                  |
| **SSE**                               | Server-Sent Events: one-way server → client stream used for Live events.                                                                                                            |
| **Contract-first**                    | Write `openapi.yaml` first; generate types and derive the mock from it.                                                                                                             |
| **Zod schema**                        | Runtime validator; source of record shapes and form validation.                                                                                                                     |
| **Vertical slice**                    | A feature folder holding its view, components, hooks, and utils together (`pages/tasks/`).                                                                                          |
| **URL adapter**                       | Two-way mapping between flat query params and Refine's `CrudFilter[]`/`CrudSort[]` state.                                                                                           |
| **Page-scoped selection**             | Bulk selection applies only to rows visible on the current page and is cleared when the list request changes.                                                                       |
| **Explicit-clear intent**             | A form's "Clear" action recorded separately because react-hook-form treats "back to default" as unchanged.                                                                          |
| **Coalescing**                        | Collapsing a burst of live events into at most one refetch per window (250 ms on the Dashboard).                                                                                    |
| **System Role**                       | `admin` or `member`; cannot be deleted or deactivated.                                                                                                                              |
| **Last-Administrator guard**          | The API refuses a write that would leave no User holding `admin`.                                                                                                                   |

## Naming conventions you will see

- `use-*.ts` — React hooks; `*.tsx` — components.
- `index.ts` in each `pages/<feature>/` is the public entry; `index.ts` in a
  package directory is its public API barrel.
- `build*` / `parse*` — serialize / deserialize URL state.
- `toPublic*` — project a stored record into the contract's response shape.
- `normalize*` — repair legacy stored data on read.
- `ensure*` — idempotent seeding/initialization.
- `is*` — predicates (often shared policy).
- `track` — emit a Business event; `log` — diagnostic log.
