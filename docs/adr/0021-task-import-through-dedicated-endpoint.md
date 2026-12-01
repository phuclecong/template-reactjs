# Task import writes through a dedicated endpoint, not `useImport`

**Status**: accepted

Refine's `useImport` only calls `create`/`createMany`; it cannot update
existing records, preview a file, or report which rows changed. This repo's
`simple-rest` provider omits `createMany` and ignores arbitrary `meta`, so the
Refine-documented upsert pattern (`meta: { upsert: true }` intercepted inside
`createMany`) has no home without wrapping the third-party provider. Export
stays on `useExport`; import does not use `useImport`.

## Decision

- `POST /tasks/import` is the only write path for CSV import. Its body carries
  parsed rows plus `dryRun`; both modes run the same classification (validate
  the row, resolve the assignee email, decide create vs update), so the
  preview cannot disagree with the write.
- Rows with a known `id` update that Task; rows without an `id` create one; an
  `id` that does not exist is a row failure. The server owns ids — `POST
  /tasks` already ignores client-supplied ids.
- Writes are best-effort: valid rows apply, invalid rows return as
  `Row failure`s. Duplicate ids within one file make every occurrence a
  failure, since two rows claiming one id have no defensible merge order.
- The `Import preview` is the endpoint's dry run. The client only rejects
  file-level problems Papa Parse can answer: parse errors, unknown or
  duplicate headers, an empty file, and the row/byte limits.
- The web hook `useTaskImport` composes Papa Parse (parse), `useCustomMutation`
  (dry run and apply), `useInvalidate` (list refresh), and the existing
  notification/analytics vocabulary. It is justified under AGENTS.md because no
  Refine hook covers parse → preview → upsert: `useImport` cannot update, and
  `useCustomMutation`/`useInvalidate` are the composed primitives, as in
  ADR-0019.
- Import is administrator-only: `accessControlProvider` gains an `import`
  action for `tasks`, the UI reads it with `useCan`, and the endpoint
  independently returns 403 so a hidden button is never the security boundary.
- The endpoint publishes Task live events for created and updated ids,
  batched, matching the other write handlers.

## Considered Options

- **Provider wrapper plus `useImport` with `meta.upsert`** (the Refine guide's
  route): keeps the standard hook, but wraps a third-party provider so
  `createMany` performs an upsert — a standard method doing a non-standard
  thing — and still offers no preview and no per-row failure report.
- **Client-side match and per-row `create`/`update`**: no contract change, but
  N requests, a read-then-write race, and the classification duplicated in a
  mock that a FastAPI backend must later reimplement.
- **Extend `PATCH /tasks/bulk`**: it only updates; creates need a different
  payload and permission story.

## Import semantics

Headers are trimmed and matched case-insensitively; unknown or duplicate
headers are file errors; `createdAt`/`updatedAt` are not importable. Only
columns present in the header are written, and an empty cell clears an
optional field. Enums are exact lowercase; `dueDate` is ISO 8601 with `Z` or
an offset. A create with an empty `status` takes `todo`; an update cannot
clear `status`. An empty `assignee` means unassigned — deliberately unlike
`POST /tasks`, which defaults a missing assignee to the caller, because an
import must write what the file says. Limits are 5,000 data rows and 5 MB,
enforced in the dialog and re-checked by the endpoint.

## Consequences

- `openapi.yaml`, the MSW handlers, and the fake `DataProvider` in web tests
  all gain the import endpoint; the contract remains the source of truth
  (ADR-0001).
- Export stays on `useExport` with the table's current filters and sorters;
  `mapData` emits the seven columns (`id`, `title`, `description`, `status`,
  `priority`, `assignee`, `dueDate`) and resolves `assigneeId` to an email
  from the users lookup, fetched on demand.
- `papaparse` must return to the browser build; see ADR-0022.
- The default Refine path (`useImport`) is intentionally unused. A future
  reader should not "simplify" the import hook back to it without reopening
  this ADR.
- **Superseded in part by ADR-0027**: import is no longer Administrator-only.
  It follows the Tasks Page's Edit permission; `accessControlProvider` still
  exposes the `import` action, now derived from Page access, and the endpoint
  still returns 403 independently.
