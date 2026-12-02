# Flat authenticated routes with client-side legacy aliases

**Status**: accepted

The authenticated pages live at top-level paths — `/tasks`, `/users`, `/settings` — instead of under `/dashboard`, so links point at the page rather than at a nesting level the app no longer uses. `/dashboard` remains the canonical authenticated home but renders a heading-only placeholder: the requirement makes it the post-login destination, and handing that role to `/tasks` would make Tasks the de facto home. Every old `/dashboard/*` URL stays mapped as a client-side `<Navigate replace>` alias outside the auth gate; a 404 would break bookmarks, and a static Vite SPA has no server rewrite or catch-all to fall back on. Query strings and hashes are deliberately not preserved: table state (search, filters, sort, pagination) is URL state, so a legacy bookmark can carry a view, but no internal link emits a legacy URL with query state and a redirect wrapper is not worth the surface for a transitional path.

## Consequences

- `/dashboard` is a lazy route inside the same shell as the other authenticated pages, so the placeholder costs its own chunk rather than bytes on `/login` or `/tasks`.
- ~~`DashboardLayout` and `DashboardShell` keep their names: **Dashboard** names the authenticated surface (see `GLOSSARY.md`), not the `/dashboard` prefix.~~ Superseded by ADR-0020's glossary change: **Dashboard** now names the home page and the persistent frame is the **App shell**, so the pair was renamed to `AppShellLayout`/`AppShell`. The routing decision above is unchanged.
- A catch-all 404, HTTP redirects, or query/hash preservation require revisiting this ADR.
- **Superseded in part by ADR-0027**: `/dashboard` is the post-login destination only when the User can view it; otherwise home resolves to the first accessible Page in navigation order, or the in-shell No-access page.
- **Amended by ADR-0028**: `/` resolves to the Page marked as the Home Page when the User can view it, otherwise to the first accessible Published Page in navigation order, or to the in-shell No-access page.
