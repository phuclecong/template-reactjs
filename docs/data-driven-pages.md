# Data-driven Pages

Pages are top-level destinations in the authenticated App shell. Their
definitions live in the database (the in-memory mock in this template), so an
Administrator can create, retire, and reorder destinations without editing the
router or the sidebar. The Page component still ships in code: a browser cannot
load a component that did not exist at build time.

ADR-0028 records the decision. The vocabulary below matches
[`GLOSSARY.md`](../GLOSSARY.md).

## System Pages and Custom Pages

| Category        | Pages                  | Rules                                                                                                 |
| --------------- | ---------------------- | ----------------------------------------------------------------------------------------------------- |
| **System Page** | Users, Roles, Settings | Seeded, always published, cannot be deleted or unpublished, guarded by static `requirePageLevel` code |
| **Custom Page** | everything else        | May be unpublished and deleted; Dashboard and Tasks are seeded Custom Pages                           |

Custom Pages include the template's seeded Dashboard and Tasks. "Custom" means
"not a System Page", not "created from `/pages`".

## Operator workflow

A Page definition and its Page component ship on different clocks: the
definition is data, the component is a build artifact.

1. **Create the Draft Page.** In `/pages`, choose **New Page** and set the slug
   (derived from the English title and editable until the first save), localized
   titles and description, icon, section, order, access mode, Page admins, and
   Page permissions. The new Page is saved as a Draft Page and is absent from
   navigation.
2. **Ship the Page component.** Add
   `apps/web/src/pages/<slug>/index.tsx`. The directory name must equal the
   slug. The component is discovered at build time and loaded lazily by the
   governed `/{slug}` route.
3. **Ship the Page manifest.** Add `apps/web/src/pages/<slug>/page.config.ts`
   beside the component, declaring the API endpoints whose access the Page
   grants (see below).
4. **Regenerate endpoint claims.** Run
   `pnpm --filter @workspace/api generate:page-endpoints`. The generator writes
   the checked-in API artifact `packages/api/src/generated/page-endpoints.ts`.
   Commit it with the manifest.
5. **Deploy.** The build must include the component and the manifest before the
   Page can be published. The API stores the status but cannot verify code.
6. **Publish.** An Administrator or one of the Page's Page admins publishes the
   Page. Only then does it appear in navigation and resolve for other Users.

Publishing is blocked in the UI until both the Page component and the manifest
are present in the current build. A Page definition without them stays a Draft.

### Reserved slugs

These slugs never resolve to a Page and creation rejects them:

```
dashboard, tasks, users, roles, settings,
login, register, forgot-password, reset-password,
profile, pages, api
```

The first five are the seeded Pages (whose slugs stay reserved even if the Page
is deleted); the rest are authentication, Profile, Pages administration, and the
API prefix.

## Routing

- `/` resolves to the Home Page when the caller can view it, otherwise the first
  accessible Published Page in navigation order, otherwise the in-shell
  No-access page.
- The static routes (`/login`, `/register`, `/forgot-password`,
  `/reset-password`, `/profile`, `/pages`) win over the catch-all.
- A single governed `/:slug/*` route under the protected App shell resolves
  every other top-level path to its Page definition and lazily loads
  `src/pages/<slug>/index.tsx`.
- Unknown or deleted slugs, and Pages the caller may not view, render the
  in-shell No-access page. A published Page whose component is missing from the
  build renders a distinct in-shell "not implemented" surface.

Navigation is derived from Page definitions: published, viewable Pages grouped
by their sidebar section (`manage` or `preferences`), ordered by `order` then
slug. A Page with no section is routable but absent from navigation.

## Developer guide

### Page component

```
apps/web/src/pages/<slug>/index.tsx
```

The directory name is the slug. Only directories that contain a Page component
are included; `auth`, `no-access`, `page-admin`, and `profile` are application
surfaces, not Pages. Components load lazily, and intent prefetch warms the exact
chunk the route will render.

### Page manifest

A Custom Page declares its endpoint claims beside its component:

```ts
// apps/web/src/pages/reports/page.config.ts
import { definePage } from "../page-manifest"

export default definePage({
  slug: "reports",
  endpoints: [
    { method: "GET", path: "/api/reports/summary", level: "view" },
    { method: "POST", path: "/api/reports/refresh", level: "edit" },
  ],
})
```

- `slug` must equal the directory name; the generator rejects a mismatch.
- `method` is an upper-case HTTP verb.
- `path` is an absolute API path. Query strings are ignored when matching;
  `{id}` and `:id` segments are wildcards.
- `level` is `view` or `edit`; an `edit` claim also satisfies a `view`
  requirement.
- Duplicate claims, and the same method/path claimed at different levels, fail
  generation.

### Generated claims artifact

The API never imports web code. The generator loads every manifest and writes
`packages/api/src/generated/page-endpoints.ts`, which the server consumes:

```bash
pnpm --filter @workspace/api generate:page-endpoints  # write the artifact
pnpm --filter @workspace/api check:page-endpoints     # fail if it is stale
```

Commit the regenerated artifact whenever a manifest changes. The API package's
`build` script runs the check, so `pnpm build` (turbo) fails on a stale artifact
or on any manifest validation error instead of shipping drifted claims.

### Endpoint authorization

Every handler calls `requireEndpoint(request, { method, path }, level)` from
`packages/api/src/page-endpoint-access.ts`. The resolver:

1. returns `401` when there is no session;
2. allows the request when **any** matching claim's Page still exists and grants
   the required level to the actor;
3. otherwise returns `403` (fail closed).

A manifest does not auto-enforce: a handler that omits the resolver call is
unguarded. The claim-coverage test
(`packages/api/test/page-endpoint-coverage.test.ts`) enumerates manifest claims
against the OpenAPI paths and checks that shared endpoints are guarded, but a
missing call inside a handler remains a review risk.

The test also surfaced `GET /api/tasks/{id}` as a previously unguarded
operation; #158 closed it with the handler above and the Tasks manifest claim,
so that change removes an authorization gap rather than widening the spec.

**Shared endpoints keep OR semantics.** The User catalogue, Role catalogue, and
live channel are reachable when either the System guard or a matching Custom
Page claim grants access:

| Endpoint      | Grants                                                         |
| ------------- | -------------------------------------------------------------- |
| `GET /users`  | System Users view **or** a matching claim                      |
| `GET /roles`  | System Roles view **or** System Users view or a matching claim |
| `GET /events` | Tasks view or Dashboard view via claims                        |

**Deleted Pages fail closed.** A Page's claims stay in the generated artifact,
but a claim only grants while its Page definition exists. Deleting a Page
therefore makes its endpoints unreachable; a manifest with no Page definition
is ignored with a development warning.

## In-memory mock

The mock backend keeps Page definitions in memory and does not persist them.
Creating, editing, or deleting a Page resets on a full page reload: the mock
reseeds the five seeded Pages, so a deleted Dashboard or Tasks returns.
Production backends replace this with durable storage; the contract and the
claims artifact are unchanged.
