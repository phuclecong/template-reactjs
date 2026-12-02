# `web` — the Refine + React Router app

The user-facing app: an authenticated dashboard with Tasks, Users, and Settings
pages. Domain-specific code (Tasks, Users, auth, settings) lives here. It may
import from the three workspace packages, but never the reverse:

| Package                 | What it owns                                                                                                                                                                                                                      |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@workspace/ui`         | Presentational primitives (Button, Dialog, Field, Sidebar, …)                                                                                                                                                                     |
| `@workspace/shared-lib` | Shared table and write infra: React Router-coupled `useTableShell`, `createTableUrlAdapter`, the bulk-action lifecycle (`useBulkActions`, `useClearIntent`), table parts. It has no domain knowledge and never imports `apps/web` |
| `@workspace/api`        | The OpenAPI contract, zod schemas, and the MSW-backed mock API                                                                                                                                                                    |

## Stack

React Router 7 · React 19 · Vite · [Refine](https://refine.dev) (the single
data/auth backbone) · TanStack Query / Table · react-hook-form + zod · i18next
(en/vi) · MSW (mock API) · Tailwind / shadcn.

## Layout

| Directory         | What lives there                                                                                                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `src/`            | Entry (`main.tsx`), the `App` router tree, and the `providers` tree                                                         |
| `src/routes/`     | Route components, the auth guard, and the app-shell layout                                                                  |
| `src/components/` | Cross-cutting app shell — `AppShell`, `AppSidebar`, theme/MSW gates                                                         |
| `src/pages/`      | Page components (`<slug>/index.tsx` + `page.config.ts`) and app surfaces (`auth/`, `no-access/`, `page-admin/`, `profile/`) |
| `src/providers/`  | Refine providers — data, live, auth, access-control, i18n, notifications, audit                                             |
| `src/utils/`      | Auth transport, i18n engine, HTTP error/currency helpers                                                                    |
| `test/`           | Vitest unit tests, one per provider/utility                                                                                 |
| `e2e/`            | Playwright specs and shared helpers                                                                                         |

## Routing

Routes are data-driven (ADR-0028): the database owns the Page definitions, and a
single governed catch-all resolves them.

| Route                                                        | Renders                                                                                       |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `/`                                                          | Home resolver: the Home Page, else the first viewable published Page, else in-shell No-access |
| `/login`, `/register`, `/forgot-password`, `/reset-password` | Auth forms (`pages/auth`)                                                                     |
| `/profile`                                                   | The caller's Profile (`pages/profile`)                                                        |
| `/pages`                                                     | Pages administration (`pages/page-admin`)                                                     |
| `/{slug}` and `/{slug}/*`                                    | The Page definition's lazily loaded component (`pages/<slug>/index.tsx`)                      |

The static routes are declared as explicit siblings, so they (and the reserved
slugs) win over the catch-all. Authenticated routes share
`src/routes/app-shell-layout.tsx`, which renders the sidebar + app shell around
the routed page. A `<ProtectedRoute>` guard bounces unauthenticated visitors to
`/login`, and `<RedirectIfAuthed>` bounces authenticated visitors away from the
auth pages. Unknown or deleted slugs — and Pages the caller may not view — render
the in-shell No-access page; a published Page whose component is missing from the
build renders a distinct in-shell "not implemented" surface.

## Pages

A Page's definition lives in the database; its implementation lives in this
build:

- **Page component** — `src/pages/<slug>/index.tsx`. The directory name must
  equal the slug. It is discovered by `import.meta.glob`, loaded lazily by the
  catch-all, and warmed by intent prefetch. Non-Page directories (`auth`,
  `no-access`, `page-admin`, `profile`) are excluded.
- **Page manifest** — `src/pages/<slug>/page.config.ts`, beside the component.
  It declares the API endpoints whose access the Page grants via
  `definePage({ slug, endpoints })`. A generator turns manifests into the
  API-owned `packages/api/src/generated/page-endpoints.ts` artifact.
- **Publish gate** — the Pages table blocks publishing until the current build
  ships both the Page component and the manifest. A definition without them
  stays a Draft.
- **Navigation** is derived from the published, viewable Page definitions
  grouped by section and ordered by `order` then slug; titles and icons also come
  from the definition.

The sidebar, breadcrumb, and home destination all read the same Pages query
(`usePageAccess`). Page mutations invalidate it; Page changes are not Live
events. See [`docs/data-driven-pages.md`](../../docs/data-driven-pages.md) for
the operator workflow, reserved slugs, and endpoint claims.

Feature code for a Page lives in the same directory as its component; the
feature folders table below shows the shapes.

## Feature folders

Each user-facing feature is a vertical slice under `src/pages/<feature>/`
(ADR-0006): an `index.tsx` view as the public entry, with `components/`,
`hooks/`, and `utils/` added only where needed. A feature's view, table,
filters, hooks, and local domain types change together, so they live together.
For a Page, the directory name is also its slug.

| Feature      | Shape                                                         |
| ------------ | ------------------------------------------------------------- |
| `dashboard`  | Live KPI cards + Recharts charts over the Task summary        |
| `tasks`      | Fullest — filters, selection, bulk actions, dialogs, row hook |
| `users`      | Minimal — one filter, inline `useList`, no selection          |
| `roles`      | Role administration table + bulk actions                      |
| `page-admin` | `/pages` administration, create/preview/edit dialogs          |
| `reports`    | End-to-end publishing fixture Page (component + manifest)     |
| `auth`       | `LoginForm` / `RegisterForm` (inline forms, no dialogs)       |
| `settings`   | Inline forms + theme/locale controls, no table                |

New resources follow the same recipe — see the `create-table`, `create-form`,
and `create-dialog` skills in [`.claude/skills/`](../../.claude/skills/).

## Data and providers

Refine is the single backbone for cross-cutting concerns (ADR-0002); everything
is wired once in `src/providers/index.tsx` and pages fetch through Refine hooks
(`useList`, `useGetIdentity`, `useCustomMutation`, …).

| Provider                  | What it does                                                                                          |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| `data-provider`           | `simple-rest` pointed at `VITE_API_URL` (or `/api` in mock mode); attaches the in-memory access token |
| `live-provider`           | Custom SSE LiveProvider (`EventSource`) that feeds Refine's `useSubscription` (ADR-0020)              |
| `auth-provider`           | Login/register/logout via the auth transport; in-memory token + user                                  |
| `access-control-provider` | Derives resource capability from the caller's Page access snapshot (Administrator = everything)       |
| `notification-provider`   | Refine's notification bus → sonner toasts                                                             |
| `i18n-provider`           | Delegates to the shared i18next engine (ADR-0004)                                                     |
| `audit-log-provider`      | Stub with a real interface; echoes writes, no persistence yet                                         |

**Mock vs. real backend.** With `VITE_API_URL` unset, the app runs fully against
an in-browser MSW worker (started on the first `/api` request by
`src/utils/mock-worker.ts`, which dynamically imports `src/utils/msw.ts`). Set
`VITE_API_URL` and the app calls the real backend at that origin directly (CORS
must be enabled on the backend).

**Live updates.** The Dashboard subscribes to `resources/tasks` through the
custom SSE provider (ADR-0020); a Task write publishes an event and the
Dashboard refetches its summary. In mock mode MSW's `sse()` handler serves
`/api/events` from a simulated activity loop, so the charts move without a
second client. Set `VITE_MOCK_LIVE_ACTIVITY=false` to disable that loop (the
Playwright suite does this and drives the mutation itself). The `/api/events`
stream authenticates with an `access_token` query parameter because native
`EventSource` cannot set headers; a real backend may prefer a cookie or a
short-lived stream token.

## Auth

Client-side auth (ADR-0003): the auth forms call the auth transport
(`utils/auth-client.ts`) and the provider holds the access token in memory —
never `localStorage`. There is no server, so there is no httpOnly cookie. The
session is mirrored to `sessionStorage` (not `localStorage`), so a reload keeps
the user signed in while closing the tab ends the session.

Password login and Google sign-in share one success path:

- **`src/providers/auth-provider.ts`** calls `utils/auth-client.ts` and holds the
  token/user in memory. `login` accepts either `{ email, password }` or
  `{ idToken }`; an ID token calls `googleLogin` (`POST /auth/google`) and
  persists the session exactly like a password login.
- **`src/pages/auth/components/google-sign-in-button.tsx`** is the shared Google
  control rendered by both `LoginForm` and `RegisterForm`; it uses Refine's
  `useLogin({ idToken })` hook.
- **`src/routes/protected-route.tsx`** gates navigation.

Google sign-in has three configurations (the full table and Google Cloud setup
are in [the deployment guide](../../docs/deployment.md#google-sign-in)):

- **Real** — `VITE_GOOGLE_CLIENT_ID` set: the component dynamically imports the
  Google Identity Services adapter, initializes with the client ID, and renders
  Google's own button. A script failure surfaces a translated inline error while
  the password form stays usable. The client ID is public, needs no client
  secret, and the app origin must be listed under Google's authorized JavaScript
  origins. See [ADR-0025](../../docs/adr/0025-google-sign-in-gis-id-tokens.md).
- **Demo** — client ID unset and `VITE_API_URL` unset: a "Continue with Google
  (demo)" button signs in as the fixed in-memory identity `google@example.com`
  (Grace Google) with no Google Cloud project required.
- **Hidden** — client ID unset and `VITE_API_URL` set: no Google UI renders, so
  a real-backend deployment never shows a control that cannot work; a warning is
  logged in development.

The demo path is gated on a compile-time `VITE_API_URL` read (ADR-0024), so
real-backend builds contain no demo credential.

## i18n

Client-side i18next (ADR-0004), resolved without a URL segment. Dictionaries
live in `utils/translations/en.ts` and `vi.ts`; `vi` is typed
`Translation = typeof en`, so the two must share every key — drift fails
typecheck. Add both whenever you add user-facing strings.

## Commands

Run from the repo root with `--filter`:

| Command                       | What it does                |
| ----------------------------- | --------------------------- |
| `pnpm --filter web dev`       | Start the Vite dev server   |
| `pnpm --filter web build`     | Production build            |
| `pnpm --filter web typecheck` | `tsc --noEmit`              |
| `pnpm --filter web lint`      | ESLint                      |
| `pnpm --filter web format`    | Prettier                    |
| `pnpm --filter web test`      | Vitest unit tests           |
| `pnpm --filter web test:e2e`  | Playwright end-to-end tests |
