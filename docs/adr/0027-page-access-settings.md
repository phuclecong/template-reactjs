# Page access settings replace resource-level Role authorization

**Status**: accepted; the closed five-Page set, the static registry, and the Administrator-only `/pages` gate are superseded by ADR-0028

Every Page previously had no access settings of its own: `ProtectedRoute` checked authentication only, the sidebar showed every link to every signed-in User, and authorization lived in the resource/action policy of `accessControlProvider` and the API (Administrator everything; member-equivalent otherwise). The requirement is that each Page carries its own access settings — a Page admin, public/private access mode, and view/edit permissions for Users and Roles. This ADR makes **Page access settings the page-level authority** and leaves per-record invariants (task ownership, the last Administrator, password rules) in the API.

## Decision

### Pages

Five Pages are governed: Dashboard, Tasks, Users, Roles, and Settings. A Page is a top-level destination: every path nested under it (task detail, import, table state) belongs to it. Profile and the authentication pages are not Pages; Profile stays available to every authenticated User so they can always change their password. "Public" means any authenticated User — never an anonymous visitor.

### Page access settings

- **Access mode**: `public` or `private`. Public = every User may view and edit the Page. Private = only its Administrators, Page admins, and Page-permission holders may access it.
- **Page admins**: a non-empty set of Users and Roles. Every active Page admin has full view and edit access and may add or remove any Page admin, including themselves; adding and removing Page admins is the transfer mechanism. A write that would leave zero Page admins is rejected, including deleting a User or an unheld Role that is the sole Page admin of a Page. An inactive Role confers no Page-admin power and no Page permission (ADR-0026); its entries stay and reactivation restores the power.
- **Page permissions**: on a private Page, a User or Role may hold a `View permission` or an `Edit permission`. View opens the Page and its read actions; Edit adds write actions. Edit implies View. Page permissions never grant administration: that is for Administrators and Page admins. Administrators and Page admins need no permission. Lists are subject records (`user` or `role`), reject duplicates and a Page admin who is also a permission holder, and never include Administrators.
- **Administrators**: holding the Administrator System Role grants implicit, unrevocable view and edit access to every Page and the right to administer every Page's access settings. Administrators do not appear in Page admins or Page permissions. The existing Administrator predicate ignores Role status; this ADR does not change it.
- Page permissions are retained when a Page switches to public but ignored; switching back to private restores them.

### Enforcement

The API is authoritative; the client mirrors it (ADR-0003). Every Page-scoped endpoint requires View on its Page for reads and Edit for writes; an Administrator bypasses. Mapping: Users view → `GET /users`; Users edit → `PUT /users/{id}/roles`, `DELETE /users/{id}`; Roles view → `GET /roles`, `GET /roles/{id}`; Roles edit → role create/update/delete/bulk; Tasks view → `GET /tasks`, export, live channel; Tasks edit → task create/update/delete/bulk/import; Dashboard view → `GET /dashboard` and the Dashboard's live subscription; Settings has no API, so its access settings are UI-only. Profile and auth endpoints (`/users/me`, password, login) are exempt. Auxiliary catalogue reads follow the Page that needs them: the Users Page may read the Role catalogue under Users view because its filter needs it, and the Tasks Page may read the User catalogue under Tasks view because assignee display, the assignee picker, and export need it. These reads return the existing resource projections. Denials are 403 for an authenticated caller, 401 for an unauthenticated one.

One data invariant remains: only an Administrator may add or remove the Administrator System Role, or delete a User holding it. Everything else on Users follows Users edit, so a Users-edit holder may assign non-Administrator Roles — and thereby the Page access those Roles carry — but cannot mint Administrators.

### Reading access on the client

`GET /pages` returns every authenticated caller the Page list and the caller's effective access (view/edit, Page admin, Administrator) — full access settings only for Pages the caller administers. `GET /pages/{id}` returns full settings to an Administrator or that Page's admin; `PUT /pages/{id}` replaces a Page's access mode, Page admins, and Page permissions atomically (last-write-wins). One shared query backs the sidebar, the route guard, and action checks; saving invalidates it, so the actor's navigation changes immediately. Other signed-in Users see changes on their next fetch or reload — Page access settings do not emit Live events.

### Surfaces

Access settings are edited from a dialog in each governed Page's header, open to Administrators and that Page's admins, and from an Administrator-only `/pages` table that lists all five Pages and opens the same dialog. `/pages` is itself ungoverned, like Profile. Navigation hides inaccessible Pages and any section left empty.

### Seeded defaults

Dashboard, Tasks, and Settings are public. Users and Roles are private with a View permission for the `member` Role, preserving today's read-only member view. The `admin` System Role is a Page admin of all five.

### Home

`/` and the post-login destination resolve to Dashboard when the User can view it, otherwise the first accessible Page in navigation order (Tasks, Users, Roles, Settings), otherwise the in-shell No-access page. The sidebar's Dashboard link is hidden when inaccessible; the sidebar title link uses the same rule. This amends ADR-0014.

### Storage and observability

A `pages` collection (Zod record, seeded idempotently alongside the existing seeds) stores stable slug ids (`dashboard`, `tasks`, …), access mode, Page admins, Page permissions, and audit fields. Saving emits the Business event `page.access_updated` with `pageId` and `accessMode`; ids and enums only.

## Considered Options

- **Intersection** (both a Page permission and the old resource/action policy must allow): preserves today's member exceptions, but makes "public means any User can view and edit" false and leaves two disagreeing authorities.
- **Navigation-only enforcement**: hides links but leaves data authorization purely role-based; Edit would then control nothing meaningful.
- **A third "import" right**: would preserve Administrator-only Task import, but the requirement names only view and edit. Import now rides with Tasks edit.
- **Single Page admin**: simpler, but the requirement allows several Users and Roles to own a Page and to transfer it.
- **Replacing the Page-admin set only by Administrators**: would make delegated Page admins unable to transfer a Page; rejected.
- **Embedding Page access in the session like Roles**: no new endpoint, but every access change would force a re-login.
- **A central `/pages` page only**: Page admins would need a global administration surface; the per-Page dialog keeps delegation local. The central page stays Administrator-only.
- **Clearing Page permissions when a Page becomes public**: either is defensible; retaining them makes a public/private toggle non-destructive.

## Consequences

- `accessControlProvider` and the API guards consult Page access instead of the old resource/action policy; the member exceptions for Users, Roles, and Task import are removed. Existing end-to-end expectations for read-only member Users/Roles survive because of the seeds; the Administrator-only import expectation does not.
- ADR-0021's "Import is administrator-only" clause is superseded; import follows Tasks edit. ADR-0014's post-login destination is amended with the home fallback.
- A Page whose Page admins are all inactive is administered only by Administrators until a Role is reactivated.
- Making Users public, or delegating Users edit, delegates user management: the holder can redistribute non-Administrator Roles and therefore Page access. The Administrator System Role remains Administrator-only.
- Auxiliary catalogue reads widen read access across Pages: Tasks view can read the User catalogue, and Users view can read the Role catalogue. This is deliberate; dedicated lookup projections would avoid it.
- New contract paths (`/pages`, `/pages/{id}`), a new mock collection, the client access query, the dialog, `/pages`, and the No-access page all need tests; the API remains fail-closed.
- The brief's words map to the glossary as: Page owner → Page admin, Page grant → Page permission, Page visibility → Page access mode.
- **Superseded in part by ADR-0028**: Pages are data-driven. The closed five-Page set, the static registry, and the Administrator-only `/pages` gate no longer apply; the Page access settings in this ADR otherwise stand.
