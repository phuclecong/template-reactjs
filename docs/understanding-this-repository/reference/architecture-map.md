# Architecture map (one page)

The repo is a **contract-first React SPA with a fake backend that lives in the
browser**.

```
┌─────────────────────────────────────────────────────────────────────┐
│ apps/web — React 19 + React Router 7 + Refine + Vite               │
│                                                                     │
│  routes/ ──► pages/<feature>/ ──► hooks/components/utils            │
│      │              │                                               │
│      │              └── Refine hooks (useTable, useList, …)         │
│      │                          │                                   │
│      └── providers/ ────────────┤                                   │
│         data │ auth │ access    │                                   │
│         live │ i18n │ notify    ▼                                   │
│         audit                   HTTP (fetch / EventSource)          │
└─────────────────────────────────┼───────────────────────────────────┘
                                  │
        ┌─────────────────────────┴──────────────────────────┐
        │  base URL = VITE_API_URL or "/api"                 │
        │                                                    │
        ▼                                                    ▼
┌──────────────────────┐                        ┌──────────────────────┐
│ Real backend later   │                        │ In-browser MSW mock  │
│ (FastAPI, not here)  │                        │ packages/api         │
└──────────────────────┘                        │  handlers → data     │
                                                │  handlers → @msw/data│
                                                │  collections (local- │
                                                │  Storage-persisted)  │
                                                └──────────┬───────────┘
                                                           │ implements
                                                ┌──────────▼───────────┐
                                                │ openapi.yaml         │
                                                │ the single contract  │
                                                └──────────────────────┘
```

## The four layers

| Layer               | Lives in                                           | Owns                                                   | Rule                                             |
| ------------------- | -------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------ |
| **Contract**        | `packages/api/openapi.yaml` + generated `api.d.ts` | Paths, payloads, status codes, types                   | The spec is the source of truth; change it first |
| **Mock backend**    | `packages/api/src`                                 | Stateful handlers, business rules, seed data, SSE      | Browser-safe vs Node-safe split; no UI knowledge |
| **Web app**         | `apps/web/src`                                     | Routes, features, providers, auth transport            | May import shared packages; never the reverse    |
| **Shared packages** | `packages/*`                                       | UI primitives, table/bulk infra, date helpers, configs | Domain-agnostic; never import `apps/web`         |

## Dependency direction

```
apps/web ──► @workspace/shared-lib ──► @workspace/ui
    │              │                        ▲
    ├──────────────┴──► @workspace/api ─────┘
    └──► @workspace/date-utils
```

`packages/ui` and `packages/shared-lib` enforce "no app imports" with ESLint
`no-restricted-imports`. The app alias `@/` only exists in `apps/web`, so an
app-only import literally does not resolve from a package.

## Where the important things are

| Question                                           | File                                                                     |
| -------------------------------------------------- | ------------------------------------------------------------------------ |
| What does the app render at each URL?              | `apps/web/src/App.tsx`                                                   |
| What providers wrap the app?                       | `apps/web/src/providers/index.tsx`                                       |
| How do requests get a token and a base URL?        | `providers/data-provider.ts`, `utils/http-client.ts`, `utils/api-url.ts` |
| How does the mock start?                           | `utils/mock-worker.ts` → `utils/msw.ts`                                  |
| Where is the API contract?                         | `packages/api/openapi.yaml`                                              |
| Where is the mock server logic?                    | `packages/api/src/data-handlers.ts`                                      |
| Where is business logic shared by mock and client? | `packages/api/src/service.ts`                                            |
| Where is seed data?                                | `packages/api/src/collections.ts`                                        |
| Where is the shared table core?                    | `packages/shared-lib/src/hooks/use-table-shell.ts`                       |
| Where is the bulk write lifecycle?                 | `packages/shared-lib/src/hooks/use-bulk-actions.ts`                      |
| Where is the role rule?                            | `packages/api/src/policy.ts`                                             |
| Where is the live/SSE provider?                    | `apps/web/src/providers/live-provider.ts`                                |
| Why was a decision made?                           | `docs/adr/`                                                              |
| What do words mean here?                           | `GLOSSARY.md`                                                            |

## The three transports

All three ultimately talk to the same base URL, but they are separate code
paths. A newcomer who only follows the data provider will miss two of them.

| Transport                                   | Used by                                        | Entry point                                           |
| ------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------- |
| Refine `simple-rest` + `httpClient` (fetch) | List/create/update/delete through Refine hooks | `providers/data-provider.ts` → `utils/http-client.ts` |
| Plain `fetch`                               | Login/register/reset/forgot                    | `utils/auth-client.ts`                                |
| `EventSource` (SSE)                         | Dashboard live updates                         | `providers/live-provider.ts`                          |

Each calls `ensureMockWorker()` before its first request, so the mock is never
a startup gate but is always running by the time a request needs it.
