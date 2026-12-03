# 0006 · Roles and access control

**Win for this lesson:** tell the difference between a UI affordance and an
enforced rule, and know the one file that both sides read.

## The model: a Role set, not a level

A User holds a **non-empty set of Roles** ([ADR-0026](../../adr/0026-users-hold-many-roles.md)).
There is no hierarchy. Access is the **union** of every held Role's grants.

```
Bob: { member, manager }        Alice: { member }        John: { admin }
```

The special one is `admin`, a **System Role**:

- A User is an **Administrator** iff their set contains `admin`.
- `admin` and `member` cannot be deleted or deactivated.
- It is perfectly legal to hold only inactive Roles; you just have no effective
  access.
- A Role held by any User cannot be deleted until it is unassigned.

An Administrator is therefore not a rank above Member — it is a User who happens
to hold a particular Role. This distinction keeps the model additive and simple.

## One rule, two consumers

[`packages/api/src/policy.ts`](../../../packages/api/src/policy.ts) is
browser-safe and dependency-free. The API guards and the client gates import the
**same** predicates:

```ts
export function isAdministratorRoles(roleIds: readonly string[]): boolean {
  return roleIds.includes(ADMIN_ROLE_ID)
}
export function isSystemRole(roleId: string): boolean { … }
export function holdsRole(roleIds, roleId): boolean { … }
```

The ids themselves live in `system-roles.json` so non-TypeScript tooling (the
Lighthouse login script) reads the same values. If you need a new role rule, add
it here _once_; do not write a second copy in the app.

## Layer 1 — coarse gating in the client

[`providers/access-control-provider.ts`](../../../apps/web/src/providers/access-control-provider.ts)
answers whole-resource questions:

```ts
can: async ({ resource, action }) => {
  if (isAdministratorRoles(roleIdsOf(user.roles))) return { can: true }
  if (resource === "users" || resource === "roles") {
    return { can: action === "list" }
  }
  if (resource === "tasks" && action === "import") return { can: false }
  return { can: true }
}
```

Translated to policy:

| Resource / action            | Administrator | Everyone else                |
| ---------------------------- | ------------- | ---------------------------- |
| Users, Roles — list          | ✅            | ✅                           |
| Users, Roles — anything else | ✅            | ❌                           |
| Tasks — import               | ✅            | ❌ (UI hides it)             |
| Tasks — everything else      | ✅            | ✅, subject to API ownership |

The provider is intentionally **coarse**. It gates actions per resource, not per
row. Finer rules live where they can actually be enforced.

## Layer 2 — row rules in the UI

The Tasks table needs a per-row decision: "may _this_ user edit _this_ task?"

```ts
export function canModifyTask(task, currentUser) {
  return isAdministratorRoles(roleIdsOf(currentUser.roles))
      || task.assigneeId === currentUser.id
}
```

That predicate is used in three places, all fed by the same function:

- the Edit/Delete buttons (`disabled={!canModify}`),
- `enableRowSelection`, so you cannot bulk-edit a row you may not edit,
- the actions column rendering.

The Users table does the same with `isAdmin` to decide between read-only Role
chips and the inline Role-set editor. `useCan({ resource: "tasks", action:
"import" })` drives whether the Import button renders at all.

These are **affordances**: they stop the user from attempting something that
would fail. They are not the security boundary.

## Layer 3 — enforced rules in the API

The mock backend enforces the same policies independently, plus rules the UI
cannot see:

| Rule                                                                   | Where                          | Failure                                                           |
| ---------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------- |
| Admin-only role writes                                                 | `requireAdministrator`         | `403 forbidden`                                                   |
| Task update/delete only owner or admin                                 | `PATCH/DELETE /tasks/:id`      | `403 forbidden`                                                   |
| Bulk update skips rows the member does not own                         | `bulkUpdateTasks`              | per-row `forbidden` in `failed`                                   |
| Import is admin-only                                                   | `importTasks`                  | `403 forbidden`                                                   |
| A Role set must be non-empty, unique, known, and active if newly added | `validateRoleSetSubmission`    | `empty_roles`, `duplicate_roles`, `unknown_role`, `inactive_role` |
| The last Administrator cannot be removed                               | `wouldRemoveLastAdministrator` | `409 last_administrator`                                          |
| System Roles cannot be deleted/deactivated                             | `deleteRole`, `updateRole`     | `409 system_role`                                                 |
| A Role held by a User cannot be deleted                                | `deleteRole`                   | `409 referenced`                                                  |

The last-administrator guard is worth studying: it scans **all** users, so
demoting yourself is refused when you are the only admin. It is a write-time
invariant, not a UI check.

## The discipline: two questions for every rule

When you add or change an access rule, ask:

1. **What does the UI hide or disable?** (affordance — `access-control-provider`,
   `canModifyTask`, `isAdmin`)
2. **What does the API refuse?** (authority — `policy`, handler guards,
   validation)

If the answer to (2) is "nothing", the rule is cosmetic. For a template whose
front end will later talk to a real backend, that is a bug.

## Where permissions come from

`authProvider.getPermissions()` returns `roleIdsOf(inMemoryUser.roles)` — a
string array, matching Refine's documented convention. `roleIdsOf` accepts both
Role summaries and raw records, so callers do not need to know which shape they
hold. The session itself stores Role **summaries** (`{ id, title, status }`) so
the shell can render titles without an extra request.

## Your win

Given "members should be able to import Tasks", you should name the exact
changes and the authoritative one:

1. `policy.ts` if a new predicate is needed.
2. `access-control-provider.ts` to stop denying `tasks/import`.
3. `TasksTable`'s `useCan` gate will then render the button automatically.
4. `data-handlers.ts` `importTasks` must allow non-admins — **this is the real
   change**; without it the UI lies.
5. Tests in `packages/api/test/policy.test.ts` and the e2e suite.

## Primary source

[ADR-0026: Users hold many Roles](../../adr/0026-users-hold-many-roles.md) and
[Refine: Access Control Provider](https://refine.dev/docs/core/providers/access-control-provider/).
Then read `policy.ts` and `access-control-provider.ts` side by side — they are
short and they are the whole client-side story.

**Next:** [0007 · Tables, filters, and the URL](0007-tables-filters-and-the-url.md)
· **Reference:** [Where does this go?](../reference/where-does-this-go.md)

---

_Ask your teacher (the agent) to trace any permission through all three layers._
