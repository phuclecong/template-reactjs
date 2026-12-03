# Where does this code go?

One decision table to use before creating a file. When two rows look plausible,
choose the **narrowest** one: a feature file can always be promoted later; a
shared package cannot depend on a feature.

## Decision table

| You are adding…                                | Put it in                                                                                              | Example                               |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------- |
| A page for a new entity                        | `apps/web/src/pages/<feature>/` (vertical slice) + a thin route in `src/routes/` + a lazy loader entry | `pages/tasks/`                        |
| A component used by one feature                | `pages/<feature>/components/`                                                                          | `tasks-table.tsx`                     |
| A hook used by one feature                     | `pages/<feature>/hooks/`                                                                               | `use-task-import.ts`                  |
| Pure helpers used by one feature               | `pages/<feature>/utils/`                                                                               | `tasks/utils/url-state.ts`            |
| A new API endpoint or payload shape            | `packages/api/openapi.yaml` first, then handlers + schemas                                             | `POST /tasks/import`                  |
| Mock business logic shared with the client     | `packages/api/src/service.ts` (framework-free)                                                         | `loginUser`, `googleLogin`            |
| A record schema or enum                        | `packages/api/src/schemas.ts` (browser-safe)                                                           | `taskStatusSchema`                    |
| Seed / collection / persistence                | `packages/api/src/collections.ts`                                                                      | `seedDb`                              |
| A role rule or System Role predicate           | `packages/api/src/policy.ts`                                                                           | `isAdministratorRoles`                |
| A table/URL/bulk mechanism used by 2+ features | `packages/shared-lib/src/`                                                                             | `useTableShell`, `useBulkActions`     |
| A generic UI primitive (Button, Dialog, Table) | `packages/ui/src/components/` (shadcn vendored)                                                        | `button.tsx`                          |
| A date conversion shared by API/UI/URL         | `packages/date-utils/src/`                                                                             | `localStartOfDayUtcInstant`           |
| Cross-cutting shell chrome                     | `apps/web/src/components/`                                                                             | `app-shell.tsx`, `error-boundary.tsx` |
| A concern every page needs (data, auth, live)  | `apps/web/src/providers/`                                                                              | `live-provider.ts`                    |
| User-facing text                               | `apps/web/src/utils/translations/en.ts` **and** `vi.ts`                                                | `tasks.columns.title`                 |
| A test for a web unit                          | `apps/web/test/<subject>.test.ts(x)`                                                                   | `task-import.test.ts`                 |
| A test for an API rule                         | `packages/api/test/<subject>.test.ts`                                                                  | `policy.test.ts`                      |
| An end-to-end flow                             | `apps/web/e2e/<flow>.spec.ts`                                                                          | `tasks-import.spec.ts`                |
| A decision worth remembering                   | `docs/adr/NNNN-slug.md` (increment the number)                                                         | `0026-users-hold-many-roles.md`       |
| A new domain word                              | `GLOSSARY.md` at the repo root                                                                         | "Role set"                            |

## Hard boundaries

1. **`packages/*` must never import `apps/web`.** Enforced by ESLint. The app
   alias `@/` does not resolve inside packages, so it also fails at build time.
2. **`packages/ui` must stay domain-agnostic.** It knows Button and Dialog, not
   Task or Role.
3. **`packages/shared-lib` may know React Router and Refine, but not the
   domain.** It may not import `@workspace/api` domain types for Tasks/Users; it
   may import shared contract values like enums.
4. **`packages/api/src/data-handlers.ts` must stay browser-safe:** no
   `node:fs`, no `fromOpenApi`, no top-level `await`.
5. **`packages/api/src/service.ts` must stay framework-free:** no MSW, no
   `Request`/`Response`, no top-level `await`.
6. **`apps/web` may import any package. Packages may not import each other in a
   cycle.** `shared-lib` depends on `ui`, `api`, and `date-utils`.

## The "third consumer" rule of thumb

Don't promote code to `shared-lib` because two features look similar. The
repo's review standard asks for a duplicated **rule** (not just duplicated
shape) or a third consumer, plus proven escape hatches. The bulk-action
extraction is documented as an explicit **waiver** of that rule in
[ADR-0019](../../adr/0019-shared-bulk-action-lifecycle.md), not as precedent.
