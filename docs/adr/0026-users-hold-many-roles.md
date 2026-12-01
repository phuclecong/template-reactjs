# Users hold many Roles

**Status**: accepted

A User previously held exactly one Role, stored as a scalar `roleId` and projected as an embedded `role`. Users now hold a non-empty **Role set**: the User contract carries `roles: [{ id, title, status }]`, the Access token carries `roleIds` and the browser session carries the Role summaries, and an Administrator replaces the whole set through `PUT /users/{id}/roles` with `{ roleIds }`. Access is the **union** of the held Roles' grants — no Role outranks another — so an Administrator is simply a User who holds the `admin` System Role among any others. The scalar `roleId`/`role` pair is removed rather than kept alongside, so there is one source of truth. An inactive Role grants nothing but stays in the set (so reactivation restores access without reassignment); only active Roles may be newly added. The last-Administrator guard and the rule that a held Role cannot be deleted are carried over unchanged. Stores persisted before this change are read by normalizing a legacy `roleId` to a one-element Role set; the legacy field is dropped the next time the User is written.

## Considered Options

- **Role hierarchy** (a higher Role subsumes lower ones): adds precedence rules and ordering that the template never needed; the existing policy is already "admin, or member-equivalent", which is a union of one. Rejected.
- **`POST`/`DELETE /users/{id}/roles/{roleId}` add/remove endpoints**: the UI saves a whole selection at once, and a declarative set is idempotent and atomic. Rejected.
- **Keeping the scalar `roleId` alongside `roleIds` for compatibility**: two sources of truth that can disagree. Rejected; the template has no deployed clients to protect.
- **Deleting the Role out of every holder's set**: silently changes Users' access and complicates the zero-Role invariant. Rejected in favour of the existing "a held Role cannot be deleted" rule.

## Consequences

- The Access token claim changes shape, so tokens issued before the change are invalid and the holder re-authenticates. The browser session is tab-scoped `sessionStorage`, so the cost is one re-login.
- A User may hold only inactive Roles and therefore have no effective access while still satisfying the non-empty Role set.
- The Users Role filter stays single-valued (`?roleId=...`) but now means "holds this Role" — a User with several matching Roles appears for each. ADR-0008 is unchanged.
- `getPermissions` returns the `roleIds` array, matching Refine's documented convention; nothing consumed its previous scalar return value.
- Legacy mock records survive a reload via read-time normalization, following the Due-date and `passwordVersion` precedent.
