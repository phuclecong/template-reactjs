# 0003 · Boot, routes, and the first render

**Win for this lesson:** predict exactly what renders, in what order, when
someone opens `/tasks` — signed out, then signed in.

## The boot path

```text
apps/web/index.html
  └─ <div id="root"> + <script src="/src/main.tsx">
      └─ main.tsx
          ├─ installUnhandledRejectionReporter()
          ├─ installWebVitals()
          └─ createRoot(#root).render(
               <StrictMode>
                 <ErrorBoundary>
                   <App />
```

`main.tsx` is deliberately tiny. It installs observability, then mounts one
component. The global [`ErrorBoundary`](../../../apps/web/src/components/error-boundary.tsx)
catches render errors so a broken page does not blank the browser tab.

`App` builds four concentric layers:

```tsx
<BrowserRouter>          // URL ↔ React Router
  <ThemeProvider>        // light/dark/system
    <Providers>          // QueryClient + Refine + Toaster
      <Routes>…</Routes>
```

Order matters: the route components call Refine hooks, so the routes must be
**children of `<Refine>`**, and `BrowserRouter` must be outside anything using
`useSearchParams`/`useNavigate`.

## What `Providers` wires

[`providers/index.tsx`](../../../apps/web/src/providers/index.tsx) creates one
`QueryClient`, applies the persisted locale, then mounts Refine with seven
providers:

| Provider                | Responsibility                               |
| ----------------------- | -------------------------------------------- |
| `dataProvider`          | CRUD requests via `simple-rest`              |
| `liveProvider`          | SSE subscription transport                   |
| `authProvider`          | login/logout/check/identity/permissions      |
| `accessControlProvider` | coarse `can({ resource, action })` decisions |
| `notificationProvider`  | Refine notifications → sonner toasts         |
| `i18nProvider`          | delegates to the i18next instance            |
| `auditLogProvider`      | stub with a real interface, no persistence   |

Two details that explain early behaviour:

- **Children render immediately.** The mock worker is _not_ started here; it
  starts on the first `/api` request. That is why `/login` paints and accepts
  input instantly before any mock exists.
- `<Toaster position="top-right" />` sits beside Refine, inside the query
  provider, so notifications can render anywhere.

## Route structure

`App.tsx` defines three groups:

```
/                      → redirect to /dashboard
/login /register /forgot-password   under <RedirectIfAuthed>
/reset-password                      public on purpose
/dashboard /tasks /users /roles
/settings /profile                   under <ProtectedRoute> → <AppShellLayout>
```

Why `/reset-password` is public: an emailed reset link must open whether or not
the visitor is signed in. The form can then clear the session after the reset.

The guards are client-side navigation gates
([ADR-0003](../../adr/0003-two-layer-auth.md)):

```tsx
ProtectedRoute      → if check pending: skeleton
                      if not authenticated: <Navigate to="/login" replace />
                      else: <Outlet />
RedirectIfAuthed    → the inverse, bouncing signed-in users to /dashboard
```

They gate **navigation only**. They are not the authorization system; the API
enforces access to data.

## Lazy routes and why every route has a skeleton

All page views are split out of the entry chunk. `routes/route-loaders.ts` is the
single map from path to dynamic `import()`:

```ts
"/tasks": () => import("@/routes/tasks").then(m => ({ default: m.TasksPage }))
```

`LazyRoute` feeds that loader to `RetryableLazy`, which renders the route's
skeleton while the chunk loads and offers a retry if the import fails. The
`key={path}` makes React mount a fresh lazy component when the route changes
rather than reusing the previous one.

The same loader map powers **intent prefetch**: hovering an `IntentLink` warms
the chunk the route will need. Because both paths use one map, they cannot
drift.

A route file is intentionally thin:

```tsx
// routes/tasks.tsx
import { TasksView } from "@/pages/tasks"
export function TasksPage() { return <TasksView /> }
```

The real work lives in the feature slice. The route file exists so the loader
has a named export and so routing can evolve without touching features.

## The authenticated frame

`AppShellLayout` runs _inside_ `ProtectedRoute`, so authentication is already
settled. It asks Refine for the identity, paints `AppShellSkeleton` until it
resolves, then renders:

```tsx
<AppShell user={identity}>
  <Outlet />   {/* the matched page */}
</AppShell>
```

`AppShell` owns the sidebar, the sticky header, and breadcrumbs. The page does
not draw its own navigation.

## Follow `/tasks` signed out

1. `main.tsx` → `App` → `Providers` mounts Refine.
2. `/tasks` matches `ProtectedRoute`.
3. `useIsAuthenticated()` calls the auth provider's `check()`.
4. No in-memory user → `authenticated: false`.
5. `Navigate to="/login"` replaces the entry; `RedirectIfAuthed` allows the
   login page.
6. The login route chunk loads; `AuthPageSkeleton` shows meanwhile.

## Follow `/tasks` signed in

1. `check()` finds the session user → `authenticated: true`.
2. `AppShellLayout` gets the identity → `AppShell` renders.
3. The `/tasks` chunk loads → `TasksView` gets the identity again (cached).
4. `TasksTable` mounts and calls `useTableShell` (next lesson).
5. The table skeleton gives way to rows.

## Your win

You should be able to sketch this tree from memory:

```
index.html → main → ErrorBoundary → BrowserRouter → ThemeProvider
→ Providers(QueryClient → Refine → Routes) → guard → shell → lazy page
```

and say which layer owns: the URL, the providers, the navigation gate, and the
visual frame.

## Primary source

[React Router: Declarative routing](https://reactrouter.com/start/declarative/routing)
(this is the mode the app uses — `<BrowserRouter>` and `<Routes>`), then read
[ADR-0014: Flat authenticated routes](../../adr/0014-flat-authenticated-routes.md).

**Next:** [0004 · How a request becomes data](0004-how-a-request-becomes-data.md)
· **Previous:** [0002](0002-workspace-tour.md)

---

_Ask your teacher (the agent) if any layer's purpose is still fuzzy._
