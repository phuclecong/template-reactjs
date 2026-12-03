# 0010 · Add a feature end to end

**Win for this lesson:** a repeatable checklist that takes a small change from
the contract to a tested, translated, permission-correct feature — without
guessing where anything goes.

We will use one imaginary but realistic change: **add an optional
`estimateHours` (number) to a Task**. It touches every layer, which is exactly
why it is a good final exercise. You do not need to implement it now; learn the
order.

## Before you write code

1. **Find the closest slice.** Tasks is the fullest example; Users is the
   minimal table; Roles is the CRUD/bulk example. Copy the one nearest your
   change.
2. **Read the relevant ADR.** `docs/adr/` explains why a pattern exists; if your
   change contradicts one, you need a new ADR, not a quiet workaround.
3. **Check `GLOSSARY.md`.** If you are introducing a domain word, add it with a
   definition and an "avoid" list. Consistent language is part of the codebase.
4. **Decide the boundary.** Is this domain code (`apps/web`), mock/business
   logic (`packages/api`), or genuinely shared infrastructure? See
   [Where does this go?](../reference/where-does-this-go.md).

## The order (contract first)

```
openapi.yaml
  → generated types
    → record schema + seed
      → handler validation + projection
        → client type / form schema
          → UI (column, form field, filter)
            → translations (en + vi)
              → tests (API → component → e2e)
                → gates
```

Why this order? Each layer can be checked before the next depends on it. If you
start in the UI, you will invent a payload the contract never promised.

### Step 1 — the contract

Edit `packages/api/openapi.yaml`:

- add `estimateHours` to the `Task` schema (`type: number`, nullable or
  optional, with a minimum),
- add it to `TaskCreateRequest` and `TaskUpdateRequest` (and
  `TaskBulkUpdateRequest` if bulk edit supports it),
- optionally add a query parameter if it is filterable/sortable.

Then regenerate:

```bash
pnpm --filter @workspace/api generate:types
```

Never hand-edit `src/generated/api.d.ts`.

### Step 2 — the record and the seed

In `packages/api/src/schemas.ts`:

```ts
estimateHours: z.number().nonnegative().nullable().optional(),
```

Keep it **optional while stored** if old records exist, then normalise on read —
that is the established migration pattern (`dueDate`, `passwordVersion`,
`createdAt` audit fields all do this). In `collections.ts`, add it to the two
stable seed Tasks and to `seedDb`'s generated rows.

### Step 3 — the mock handler

In `packages/api/src/data-handlers.ts`:

- `POST /tasks`: validate with Zod, default `null`.
- `PATCH /tasks/:id`: accept `undefined` (unchanged), `null` (clear), or a valid
  number.
- `PATCH /tasks/bulk`: decide whether bulk edit supports it; if yes, validate
  once and apply per row.
- `toPublicTask`: project the nullable default if the stored field is absent.

Validation belongs **before** the first write. A handler that mutates then
rejects is a bug. The role-set handler (`validateRoleSetSubmission`) is the
reference for validate-then-write.

### Step 4 — the client shape

- Import the record type from `@workspace/api/schemas` in the feature.
- Extend the form schema in `pages/tasks/utils/task-schema.ts`.
- If it is filterable, add a URL descriptor and an API filter — otherwise skip
  the whole URL/filter machinery. Not every field needs to be searchable.

### Step 5 — the UI

| Piece                            | File                                                      |
| -------------------------------- | --------------------------------------------------------- |
| Column                           | `pages/tasks/components/tasks-table.tsx` (`columns` memo) |
| Width                            | `pages/tasks/utils/column-widths.ts`                      |
| Cell renderer                    | inline, or a small component next to `task-badges.tsx`    |
| Form field                       | `pages/tasks/components/task-form-drawer.tsx`             |
| Bulk sheet (if editable in bulk) | `tasks-bulk-edit-sheet.tsx`                               |
| Filter (if searchable)           | `tasks-filter-bar.tsx` + descriptor                       |

Remember the table's **stability contract**: keep `parseUrl`/`buildUrl` at module
level and `columns` inside `useMemo` with correct dependencies.

### Step 6 — the permission question

Ask both questions from Lesson 6:

- Does the UI need to hide/disable anything? (usually no for a new field)
- Does the API need to reject anything? (e.g. a negative value, or a member
  editing someone else's Task — the existing owner/admin check already covers
  the latter)

If the field changes an access rule, update `policy.ts` once and enforce it in
the handler as well.

### Step 7 — translations

Add the label (and any hint/error) to **both**
`apps/web/src/utils/translations/en.ts` and `vi.ts`. `vi` is typed as
`Translation`, so a missing key fails `pnpm typecheck` — that is the safety net
working as intended.

### Step 8 — tests

| Layer                       | Test                                                                       |
| --------------------------- | -------------------------------------------------------------------------- |
| Schema                      | `packages/api/test/schema.test.ts` — rejects negative, accepts null        |
| Handler                     | `packages/api/test/smoke.test.ts` — create/update round-trip, projection   |
| Component                   | `apps/web/test/tasks-table.test.tsx` — renders the value; form validation  |
| E2E                         | `apps/web/e2e/tasks-write.spec.ts` — create and edit a Task with the value |
| Import/export (if included) | `task-import.test.ts`, `task-export.test.ts` — column presence             |

Choose the smallest failing test first, then widen.

### Step 9 — gates

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm --filter web test:e2e -- tasks-write
pnpm build
```

If `openapi.yaml` changed, confirm `generate:types` left no diff behind.

## The "definition of done"

A change is done when:

- the contract and generated types agree,
- stored legacy records still read correctly,
- the handler validates before writing and projects the public shape,
- the UI follows the feature's existing pattern (no new table paradigm),
- both translations exist,
- the right tests fail without the change and pass with it,
- `lint`, `typecheck`, `test`, and `build` are green,
- if the decision was non-obvious, an ADR records it.

## Common failure → first place to look

| Symptom                                | Look at                                                         |
| -------------------------------------- | --------------------------------------------------------------- |
| Type error about a missing property    | Did you regenerate types? `packages/api/src/generated/api.d.ts` |
| Table resets to page 1 on every render | `columns`/`parseUrl`/`buildUrl` identity (stability contract)   |
| 422/400 from the mock                  | Handler validation order and the request payload                |
| Old persisted records crash            | Read-time normalisation / optional stored fields                |
| Vietnamese text missing                | `vi.ts` typed against `en.ts`                                   |
| Member can edit what they should not   | UI predicate **and** handler ownership check                    |
| e2e count is wrong                     | Use `data-row-count`, not DOM node counts                       |

## Your win

You can now take a small feature request and turn it into an ordered file list,
with the contract first and the permission and test questions answered before
the code is written. That is the skill the repository is really teaching: not
memorising files, but knowing which seam a change crosses.

## Where to go next

- Re-read the [architecture map](../reference/architecture-map.md) — it should
  now feel obvious rather than abstract.
- Pick a real issue from the tracker and attempt the recipe with a small change.
- When you get stuck, use the debugging trails in
  [Lesson 4](0004-how-a-request-becomes-data.md) and
  [Lesson 9](0009-tests-and-quality-gates.md) before asking.

## Primary source

[ADR-0006: Feature folders](../../adr/0006-feature-folders.md) and
[ADR-0001: Contract-first OpenAPI](../../adr/0001-contract-first-openapi.md).
Then open `pages/tasks/` and trace one field (`dueDate`) through every file named
above — it is the model answer.

**Previous:** [0009](0009-tests-and-quality-gates.md) ·
**Start again:** [0001](0001-one-page-mental-model.md)

---

_Ask your teacher (the agent) to review your file list before you start
coding — that is the highest-leverage moment for a second opinion._
