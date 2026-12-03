# 0004 · How a request becomes data

**Win for this lesson:** trace one table fetch from a hook call to a rendered
row, and know which of the three HTTP transports you are looking at.

## The chain

```
Feature component
  └─ Refine hook            useTable / useList / useCustomMutation
      └─ dataProvider       @refinedev/simple-rest
          └─ httpClient     native fetch + bearer token
              └─ fetch(apiUrl + path)
                  ├─ real backend        if VITE_API_URL is set
                  └─ MSW service worker  otherwise
                      └─ dataHandlers   packages/api/src/data-handlers.ts
                          └─ collections @msw/data (localStorage-persisted)
```

Each link is replaceable and each has one job. Learn the seam names; most bugs
are fixed by knowing which seam to inspect.

## Step 1 — the hook

Pages do not call `fetch`. They call Refine hooks:

| Need                                    | Hook                                    |
| --------------------------------------- | --------------------------------------- |
| Paged, sorted, filtered table           | `useTable` (wrapped by `useTableShell`) |
| Simple list or dropdown options         | `useList` / `useSelect`                 |
| Custom endpoint (summary, bulk, import) | `useCustom` / `useCustomMutation`       |
| Current user                            | `useGetIdentity`                        |
| Invalidate cached list                  | `useInvalidate`                         |

Example from the Tasks feature:

```tsx
const usersQuery = useList<UserOption>({
  resource: "users",
  pagination: { pageSize: 100 },
})
```

Refine turns `resource: "users"` plus pagination into a request through the data
provider. TanStack Query caches the result under a key Refine owns.

## Step 2 — the data provider

```ts
// providers/data-provider.ts
export const dataProvider = simpleRestDataProvider(
  apiUrl,
  httpClient as unknown as AxiosInstance
)
```

`simple-rest` is Refine's data provider for REST APIs that use `_start`/`_end`
pagination and `_sort`/`_order` sorting. It _types_ its transport as an axios
instance, but the app passes a small fetch client and casts only the type — axios
itself is not bundled. The comment in that file explains why.

`apiUrl` is one line:

```ts
export const apiUrl = import.meta.env.VITE_API_URL ?? "/api"
```

So the same app talks to the mock (`/api`) in development and to a real backend
when that variable is set. [ADR-0005](../../adr/0005-client-side-data-fetching.md)
records why all fetching is client-side: this is a Vite SPA with no server
render.

## Step 3 — the HTTP client

[`utils/http-client.ts`](../../../apps/web/src/utils/http-client.ts) implements
the axios-shaped subset `simple-rest` calls (`get/post/put/patch/delete`) and
owns two behaviours:

1. **Start the mock before the first request.** `await ensureMockWorker()`.
2. **Attach the in-memory access token** as `Authorization: Bearer …`.

Non-2xx responses throw an `HttpError` carrying `statusCode` and
`response: { status, data, headers }`. That shape is what Refine and the auth
provider expect. `utils/http-error.ts` turns it into a readable description.

## Step 4 — MSW intercepts

[`utils/mock-worker.ts`](../../../apps/web/src/utils/mock-worker.ts) is a lazy
loader, not a startup gate:

```ts
if (import.meta.env.VITE_API_URL) return          // real backend: no mock
const { startMockWorker } = await import("@/utils/msw")
await startMockWorker()
```

The `VITE_API_URL` check lives _inside_ this module so Vite can fold the branch
and drop the mock chunk from a real-backend build. One module-level promise is
shared by all callers (StrictMode double-invocation included). A failed start
clears the promise so the next request can retry.

`startMockWorker` seeds the store and registers handlers:

```ts
setupWorker(
  ...dataHandlers,
  ...createLiveHandlers({ simulateActivity: … })
).start({ onUnhandledFrame: "bypass" })
```

- `dataHandlers` — stateful, hand-written, browser-safe.
- `createLiveHandlers` — the SSE endpoint, browser-only because MSW's `sse()`
  needs a global `EventSource`.
- In Node smoke tests, `handlers.ts` composes the same `dataHandlers` with a
  spec-generated fallback (`fromOpenApi`) instead.

## Step 5 — handler → business logic → collection

A handler is a thin HTTP translator. For `GET /tasks`:

1. Resolve the caller from the bearer token.
2. Validate filter values (`status`, `priority`, assignee, date bounds).
3. Filter, sort, and slice the `tasks` collection.
4. Return JSON plus `x-total-count`.

The collection is an `@msw/data` collection validated by a Zod schema and
persisted to `localStorage` via the `persist()` extension. That is why data
survives a reload but is per-browser-profile.

Business logic that the client also needs (login, register, Google, reset) lives
in `service.ts`, which is framework-free: no MSW, no `Request`/`Response`. The
handlers translate HTTP ↔ service results; the client auth provider can call the
same service indirectly through the mock.

## The whole trace, concretely

User types "auth" into the Tasks search box:

1. The filter bar debounces, then calls `changeFilters`.
2. `useTableShell` calls Refine `setFilters` and resets the page; it also mirrors
   state into `?q=auth` (next two lessons).
3. `useTable` issues `GET /api/tasks?q=auth&_start=0&_end=30&_sort=title&_order=asc`.
4. `httpClient` starts the worker if needed, attaches the token, fetches.
5. MSW routes to the Tasks list handler.
6. The handler validates, filters the collection, slices the page, returns rows
   and `x-total-count`.
7. `simple-rest` normalises the response; TanStack Query caches it.
8. `reactTable` renders the rows; `TableShellView` shows them.

If this breaks, ask in order: _is the hook firing? is the URL what I expect? did
the request reach MSW? did the handler validate? is the collection seeded?_

## Contract types vs record schemas

Two type sources coexist:

- **Generated from OpenAPI** — `packages/api/src/generated/api.d.ts`, imported
  as `@workspace/api/contract`. Use for request/response shapes that the
  contract defines.
- **Zod records** — `packages/api/src/schemas.ts`, imported as
  `@workspace/api/schemas`. Use for stored records, enums, and form validation.

`schemas.ts` is deliberately separate from `collections.ts` so a page can import
an enum without pulling `@msw/data` into its chunk. That split is worth copying
when you add types.

## Your win

Name the five seams a `GET /tasks` request crosses, in order, and say which one
you would inspect for each symptom:

| Symptom                             | First seam                      |
| ----------------------------------- | ------------------------------- |
| No request in the Network tab       | hook / component                |
| 401                                 | `httpClient` token attachment   |
| 404                                 | `apiUrl` or handler path        |
| Empty list with a 200               | handler filter or seed data     |
| Rows render but pagination is wrong | `x-total-count` / `simple-rest` |

## Primary source

[Refine: Data Provider](https://refine.dev/docs/core/providers/data-provider/) —
the method contract `simple-rest` implements — and
[MSW: Intercepting requests](https://mswjs.io/docs/http/intercepting-requests).
Then read [`packages/api/README.md`](../../../packages/api/README.md) for the
browser-safe vs Node-safe rules.

**Next:** [0005 · Authentication and the session](0005-authentication-and-the-session.md)
· **Reference:** [API surface](../reference/api-surface.md)

---

_Ask your teacher (the agent) to walk any specific request with you._
