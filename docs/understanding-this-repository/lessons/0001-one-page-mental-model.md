# 0001 · One-page mental model

> **The whole repository in one sentence:** a React dashboard that talks over
> HTTP to a fake backend running inside the browser, where that backend
> implements — and is held to — a single OpenAPI contract.

That sentence explains almost every surprising thing you will see. This lesson
gives you the picture the rest of the course hangs on.

## Why a "fake backend"?

There is no server in this repo. The future backend is a FastAPI service that
does not exist yet. To let the front end be fully functional today, the API is
**mocked** with [MSW](https://mswjs.io/): when the app calls `/api/tasks`, a
service worker intercepts the request and answers it with JavaScript handlers
and in-memory collections.

This is not a stub that returns fixed JSON. The mock is stateful: it logs users
in, validates Role sets, enforces ownership, seeds 150 Tasks, and pushes live
events. You can use the whole app without a server.

Two consequences worth internalising:

1. **The contract is the source of truth.** Paths, payloads, and status codes
   are written in `packages/api/openapi.yaml` first; TypeScript types are
   generated from it. The hand-written mock handlers implement it (the spec can
   also generate fallback handlers). Later, FastAPI implements the same
   document, and the UI should not need to change.
2. **The mock is a development convenience, not a security boundary.** Its
   tokens are base64 strings prefixed `mock.`, not signed JWTs. The real
   authorization guarantee will come from the backend.

## The four layers

```
            ┌──────────────────────────────────────────────┐
            │ 1. CONTRACT                                  │
            │    packages/api/openapi.yaml                 │
            │    "what the API promises"                   │
            └───────────────┬──────────────────────────────┘
                            │ implemented by
            ┌───────────────▼──────────────────────────────┐
            │ 2. MOCK BACKEND     packages/api/src         │
            │    handlers → business logic → collections   │
            │    "the API, in the browser"                 │
            └───────────────▲──────────────────────────────┘
                            │ HTTP (fetch / EventSource)
            ┌───────────────┴──────────────────────────────┐
            │ 3. WEB APP          apps/web/src             │
            │    routes → feature slices → Refine providers│
            │    "what the user sees"                      │
            └───────────────┬──────────────────────────────┘
                            │ imports
            ┌───────────────▼──────────────────────────────┐
            │ 4. SHARED PACKAGES  packages/*               │
            │    ui · shared-lib · date-utils · configs    │
            │    "domain-agnostic building blocks"         │
            └──────────────────────────────────────────────┘
```

Read the arrows carefully:

- The contract is implemented by the mock **and** (later) by the real backend.
- The web app reaches the mock over HTTP; it does not import the handlers.
- The app imports the shared packages. Shared packages **never** import the app.

## The stack roles (one job each)

[ADR-0002](../../adr/0002-refine-as-backbone.md) assigns each library exactly one
role so they do not overlap:

| Concern                                                                  | Owner                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------- |
| Data fetching, caching, auth, access control, notifications, i18n, audit | **Refine** providers                              |
| URL and page composition                                                 | **React Router**                                  |
| Table rendering                                                          | **TanStack Table** (via `@refinedev/react-table`) |
| Cross-cutting UI state (theme, locale)                                   | small local stores / context                      |
| HTTP mocking                                                             | **MSW**                                           |
| Record validation                                                        | **Zod**                                           |
| UI primitives                                                            | **shadcn/Base UI** vendored into `@workspace/ui`  |

If you remember "Refine owns cross-cutting providers, React Router owns
navigation, TanStack Table only draws the table", most imports will make sense.

## Trace one page in ten seconds

Visiting `/tasks`:

1. `App.tsx` matches `/tasks` under `ProtectedRoute` → `AppShellLayout`.
2. The route loader dynamically imports `routes/tasks.tsx`, which renders
   `pages/tasks/index.tsx`.
3. `TasksView` asks Refine for the current identity, then renders `TasksTable`.
4. `TasksTable` calls `useTableShell` → Refine `useTable` → the data provider
   issues `GET /api/tasks?…`.
5. The in-browser MSW worker answers from the `tasks` collection.
6. Rows render through `TableShellView`; filters, sort, and page are mirrored
   into the URL.

You will walk each step in detail later. For now, notice that the app never
imports the API implementation — only the HTTP boundary.

## What "live" means here

The Dashboard subscribes to `/api/events` via `EventSource`. When a Task write
happens, the mock publishes a **Live event** carrying ids only. The client treats
it as a hint to **refetch** the Task summary, not as data to patch into state.
One source of truth: the summary endpoint.

Because the mock lives per tab, live events do not cross browser tabs. That is
documented in [ADR-0027](../../adr/0027-sse-live-updates.md); cross-client
realtime needs the real backend.

## Your win

Without looking back, you should be able to answer:

- Where does the API's behaviour come from? _(the OpenAPI contract, implemented
  by the mock)_
- What runs the backend today? _(MSW inside the browser)_
- Which direction may dependencies point? _(app → packages, never packages →
  app)_

## Primary source

Read the repository [`README.md`](../../../README.md) top to bottom, then
[ADR-0001: Contract-first OpenAPI](../../adr/0001-contract-first-openapi.md).
Ten minutes, and the rest of this course will feel familiar.

**Next:** [0002 · The workspace tour](0002-workspace-tour.md) ·
**Reference:** [Architecture map](../reference/architecture-map.md)

---

_You are not alone in this. Ask your teacher (the agent) about anything that
did not click — that is what it is here for._
