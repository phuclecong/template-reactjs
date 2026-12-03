# 0008 · Bulk writes, overlays, and live updates

**Win for this lesson:** trace one bulk edit from the checkbox to the toast and
on to the Dashboard chart moving — naming every seam.

## The bulk-action lifecycle

A **Bulk action** is one user action applied to many records. Roles and Tasks
share one write path:
[`useBulkActions`](../../../packages/shared-lib/src/hooks/use-bulk-actions.ts),
extracted in [ADR-0019](../../adr/0019-shared-bulk-action-lifecycle.md).

The pipeline is always the same:

```
1. guard          selection is already gated by useTableShell
2. mutate         ONE request for the whole selection
3. notify         success, or a per-row failure summary
4. track          a Business event with counts
5. onDone         clear the selection
6. invalidate     mark the resource's list stale
```

### Why not `useUpdateMany` / `useDeleteMany`?

Those are the natural Refine hooks, but the `simple-rest` data provider does not
implement `updateMany`/`deleteMany`, so they cannot issue these requests. The
lifecycle composes two hooks that _do_ work:

- `useCustomMutation` performs the request through the provider's `custom`
  method (Refine still owns fetching and notification dispatch).
- `useInvalidate` invalidates the list, which `useCustomMutation` deliberately
  does not do on its own.

### What a feature supplies

```ts
useBulkActions({
  selected: selectedRows,          // already gated
  resource: "tasks",
  event: "task.bulk_action",
  keyPrefix: "tasks.bulk",         // translation namespace
  reasons: ["not_found", "forbidden"],
  track,                           // injected: shared-lib has no analytics
  describeError,                   // injected: shared-lib has no HTTP policy
  onDone: clearSelection,
  update: { url: `${apiUrl}/tasks/bulk` },
})
```

Defaults encode the shared wire contract:

| Action | Default method | Default body        |
| ------ | -------------- | ------------------- |
| update | `PATCH`        | `{ ids, ...patch }` |
| delete | `POST`         | `{ ids }`           |

A response is `{ updated | deleted, failed: [{ id, reason }] }`. Override
`values` or `method` only when an endpoint genuinely differs.

### Partial failure is a first-class outcome

The endpoint applies rows best-effort and reports failures per id. The hook
turns that into one error-typed toast whose description lists each failed row
(title + translated reason). There is no "all or nothing" illusion.

The Tasks mock additionally checks ownership per row: a member's bulk edit
updates their rows and reports `forbidden` for the rest.

## Overlays: drawers, dialogs, and lazy loading

A feature does not hand-roll modal state. It uses
[`useDialog`](../../../packages/shared-lib/src/hooks/use-dialog.ts):

```tsx
const formDialog = useDialog<TaskRecord>()

<Button onClick={() => formDialog.open()}>New</Button>
<Button onClick={() => formDialog.open(task)}>Edit</Button>
```

The hook tracks three things:

| Field     | Purpose                                       |
| --------- | --------------------------------------------- |
| `isOpen`  | whether the overlay is open                   |
| `data`    | the record being edited, or `null` for create |
| `version` | increments on open; used as a React `key`     |

### The `version` trick

Two patterns that look odd until you know why:

- **`key={version}` remounts the overlay.** A cancelled file never leaks into
  the next Import. A fresh form never keeps stale defaults.
- **Keep the drawer mounted after first open.** Base UI needs the component to
  stay mounted to animate out. Tasks remembers `sessionTask` so the drawer
  animates with the record it just showed instead of flickering to "create"
  mode.

The overlays themselves are **lazy**: `taskOverlayLoaders` maps `"form"` and
`"delete"` to dynamic imports, and `prefetchTaskOverlay` warms them on hover /
focus. `RetryableLazy` gives a failed chunk load a retry button.

### The explicit-clear problem

React Hook Form treats "value returned to its default" as **not dirty**. A bulk
edit sheet with a "Clear assignee" action therefore looks unchanged even though
the user explicitly chose to clear a field.
[`useClearIntent`](../../../packages/shared-lib/src/hooks/use-clear-intent.ts)
records that intent separately and folds it into the dirty checks. You will see
the sentinel pattern in both bulk-edit sheets.

## Live updates (SSE)

The Dashboard must move without a reload. The chain
([ADR-0027](../../adr/0027-sse-live-updates.md)):

```
mutation handler
  └─ publishTaskLiveEvent("updated", ids)        packages/api/src/live-events.ts
      └─ SSE /api/events frame                   live-handlers.ts
          └─ EventSource                          providers/live-provider.ts
              └─ Refine useSubscription           dashboard/hooks/use-task-summary.ts
                  └─ invalidate the summary query (coalesced 250 ms)
                      └─ refetch GET /dashboard/summary
                          └─ charts re-render
```

Key design choices:

- **Ids only.** A Live event says "these tasks changed", not what the new values
  are. The client refetches the authoritative summary. There is one source of
  truth for counts.
- **Coalescing.** A bulk edit can publish many ids in a burst. The Dashboard
  schedules at most one refetch per 250 ms window.
- **Channel and type filtering** happen inside the provider, so the page's
  callback only sees what it subscribed to.
- **Token in the query string.** Native `EventSource` cannot set an
  `Authorization` header, so the stream authenticates with `?access_token=…`.
  The ADR records the production alternatives (cookie or short-lived stream
  token).
- **Server is the only publisher.** The provider omits `publish`, so same-tab
  mutations stay live only because the mock's own write handlers publish.

The Dashboard header renders the transport status (`offline | connecting |
live | reconnecting`) through a small `useSyncExternalStore` hook, because
Refine's `useSubscription` exposes no transport state.

## Your win

Trace a bulk "set status = done":

1. Select rows → `TasksBulkBar` receives `selectedRows` from `useTableShell`.
2. Choose status, confirm → `useBulkActions.bulkUpdate({ status: "done" })`.
3. `PATCH /api/tasks/bulk` with `{ ids, status: "done" }`.
4. Handler updates owned rows, collects failures, publishes a Live event.
5. Hook shows success/partial-failure toast, tracks, clears selection, invalidates
   `tasks` list.
6. The table refetches.
7. The Dashboard's live subscription fires; it invalidates and refetches the
   summary after coalescing, so its charts move too.

You should be able to name the file at each step.

## Primary source

[ADR-0019: Shared bulk-action lifecycle](../../adr/0019-shared-bulk-action-lifecycle.md)
and [ADR-0027: Live updates over SSE](../../adr/0027-sse-live-updates.md). Then
[Refine: `useCustomMutation`](https://refine.dev/docs/data/hooks/use-custom-mutation/)
and [Refine: `useSubscription`](https://refine.dev/docs/realtime/hooks/use-subscription/).

**Next:** [0009 · Tests and quality gates](0009-tests-and-quality-gates.md) ·
**Reference:** [Patterns](../reference/patterns.md)

---

_Ask your teacher (the agent) to walk the live path or the overlay lifecycle in
more detail._
