# Pages are data-driven

**Status**: accepted

ADR-0027 made Page access settings authoritative, but the set of Pages was fixed in code: five slugs, a static registry, and static routes. This ADR makes the database the source of truth for Page existence, metadata, navigation, and access. An Administrator creates a Page in `/pages` with a slug, titles, description, navigation placement, access mode, Page admins, and Page permissions. The Page becomes routable only once its component and endpoint manifest ship in a build: a browser cannot load code that did not exist at build time, so the database owns routing decisions while code owns component availability.

## Decision

### Two categories

- **System Page**: Users, Roles, and Settings. Seeded, `system: true`, always published, and cannot be deleted or unpublished. They keep their existing static `requirePageLevel` guards.
- **Custom Page**: every other Page. Dashboard and Tasks are seeded as Custom Pages; all others are created in `/pages`. Custom Pages may be unpublished and deleted, and each declares its endpoint guards in a `page.config.ts` manifest.

The category is stored as `system: boolean`. Slugs for the five seeded Pages stay reserved, as do the auth routes, `profile`, `pages`, and `api`.

### Page definition

A Page definition owns its stable slug (immutable, lowercase kebab-case, unique), category, status, per-locale `title` and optional `description` (`en` required, `vi` falls back to `en`), an allowlisted icon name, sidebar `section` (`manage` or `preferences`, nullable), `order`, `isHome`, access mode, Page admins, Page permissions, and audit fields. The five seeds migrate to this shape with their current access settings; all five start published, and Dashboard is `isHome`.

Navigation is derived from the database. A Page whose `section` is null is routable but absent from navigation. `order` ties are broken by slug.

### Lifecycle

- **Create**: an Administrator calls `POST /pages`; the Page starts `draft`, with the Administrator Role stored as a locked Page admin.
- **Draft**: absent from navigation. Direct access previews the Page for Administrators and that Page's admins; everyone else sees the in-shell No-access page. A draft appears in `/pages` only to callers who administer it.
- **Publish**: an Administrator or one of that Page's Page admins sets `status` to `published`. The client blocks publishing until the build contains both the Page component and its manifest; the API stores the status and cannot verify code.
- **Unpublish / delete**: same authority. A Custom Page may be unpublished or hard-deleted; a System Page rejects both. Neither action is allowed on the current Home Page until another published Page is made home.
- **Home**: exactly one Page is `isHome`; only an Administrator may change it, and setting a new home unsets the old one atomically. `/` resolves to the Home Page when the caller can view it, otherwise the first accessible published Page in navigation order, otherwise the No-access page.

### Routing

- The static registry (`PAGE_IDS`, `PAGE_DEFINITIONS`) is removed. The database supplies the Page; a single governed catch-all (`/:slug/*`) under the protected shell resolves it. Static routes and reserved slugs take precedence.
- `import.meta.glob("src/pages/*/index.tsx")` supplies the slug-to-lazy-component map; a directory name must equal its slug. Code splitting and intent prefetch are preserved.
- Unknown or deleted slugs render the in-shell No-access page. A published Page whose component is missing from the build renders an in-shell “not implemented” surface, and its endpoints fail closed.
- `/pages` is reachable by Administrators and by any caller who administers at least one Page; the table is filtered accordingly. Creation, deletion, and `isHome` changes remain Administrator-only.

### Endpoint authorization

Each Custom Page declares `definePage({ slug, endpoints: [{ method, path, level }] })` in `page.config.ts`. A `generate:page-endpoints` script scans those files and emits a checked-in `packages/api/src/generated/page-endpoints.ts`; the API never imports the web app. The build fails when a manifest slug differs from its directory, when claims are duplicated, or when the same method and path are claimed at different levels.

Handlers authorize through `requireEndpoint(request, { method, path })`, which passes when any matching claim's Page grants the required level. System handlers keep their static check and consult the resolver on endpoints shared with Custom Pages (`GET /users`, `GET /roles`, `GET /events`), so either side can grant. A manifest does not auto-enforce anything: a handler that omits the resolver call is unguarded, so claim coverage against the OpenAPI paths is tested and reviewed.

Dashboard and Tasks are migrated in this change: their inline guards move to their manifests, and their endpoints remain reachable through the shared claims (Tasks view for the User catalogue, and Tasks or Dashboard view for the live channel).

### Contract and surfaces

`POST /pages` creates a draft; `PATCH /pages/{id}` updates metadata and status (`isHome` Administrator-only, slug and category immutable); `PUT /pages/{id}` keeps the atomic access-settings replacement; `DELETE /pages/{id}` removes a Custom Page. `GET /pages` returns published Pages to every authenticated caller plus drafts the caller administers, with full settings only where the caller administers the Page. `PageId` becomes a slug string with a pattern rather than an enum.

All Page titles and descriptions render from the database; the governed navigation translation keys are removed. Page changes emit `page.created`, `page.updated`, `page.published`, and `page.deleted` alongside `page.access_updated`, with ids and enums only and no Live events. The store remains the in-memory mock, so created Pages and deletions reset on reload; there is no persistence shim.

## Considered Options

- **Static registry (ADR-0027)**: keep the five Pages in code and let only access vary. Rejected: an Administrator cannot create a Page.
- **Full runtime route tree**: generate React Router routes from the database at runtime. Rejected: it cannot load unbundled code, so it adds complexity without additional capability.
- **Database only for access, navigation in code**: rejected as two disagreeing sources that drift.
- **Three categories (System / Seeded / Custom)**: clearer protection detail, but rejected in favour of a single System/Custom split; seeded Dashboard and Tasks are Custom.
- **Path-convention guards** (`/api/pages/{slug}/**`) instead of manifests: rejected because existing and auxiliary endpoints do not follow the convention.
- **Archive/restore instead of hard delete**: rejected; deletion is final, and the mock reseeds Dashboard/Tasks on reload.
- **Manifests that auto-enforce**: rejected; the mock has no middleware seam, so handlers call a shared resolver.

## Consequences

- The closed five-Page set, the static registry, and the Administrator-only `/pages` gate in ADR-0027 are superseded; its access-settings rules otherwise stand. ADR-0014's post-login destination is amended: `/` resolves to the `isHome` Page, with the existing first-accessible fallback.
- `PageId` is no longer a literal union; `PAGE_IDS` and the registry's Page definitions disappear, while the registry keeps reserved slugs, the icon map, and the component glob.
- A Page created in a running database cannot be published until a build ships its component and manifest. This is inherent to a static SPA and must be documented for operators.
- The generated endpoint map is a new checked-in artifact with a freshness check; forgetting `requireEndpoint` in a handler remains a review risk.
- System Pages remain protected and statically guarded, so the app can never lose its User, Role, or Settings administration surfaces.
- Component availability is a build-time fact, not a database one: a Page definition can declare a Page, but only a build can make it publishable.
