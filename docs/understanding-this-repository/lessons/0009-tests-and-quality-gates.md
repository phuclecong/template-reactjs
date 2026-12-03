# 0009 · Tests and quality gates

**Win for this lesson:** choose the right first test for a change, run only what
you need, and interpret the failure instead of guessing.

## The layers

| Layer           | Location                                      | Tool                             | Best at catching                                    |
| --------------- | --------------------------------------------- | -------------------------------- | --------------------------------------------------- |
| Package unit    | `packages/*/test/`, `src/*.test.ts`           | Vitest (Node)                    | Rules: policy, schemas, dates, aggregation          |
| API integration | `packages/api/test/smoke.test.ts`             | Vitest + MSW Node server         | Full request → handler → collection behaviour       |
| Component       | `apps/web/test/*.test.tsx`                    | Vitest + jsdom + Testing Library | Table/bulk/dialog logic with a mocked data provider |
| End-to-end      | `apps/web/e2e/*.spec.ts`                      | Playwright                       | Real browser flows, routing, accessibility, layout  |
| UI catalogue    | `packages/ui/src/**/*.stories.tsx`            | Storybook                        | Primitive states and interactions                   |
| Performance     | `apps/web/scripts/perf/`, `perf-budgets.json` | Lighthouse CI                    | Route byte/CSS budgets on a production build        |

The repo's tests are also its best documentation: each file name states the
subject, and the `describe`/`it` names state the rule. When a behaviour
surprises you, search the test names before searching the code.

## Where to add a test

| You changed…                         | Add/extend…                                                       |
| ------------------------------------ | ----------------------------------------------------------------- |
| A role predicate or System Role rule | `packages/api/test/policy.test.ts`                                |
| A Zod schema or request parser       | `packages/api/test/schema.test.ts`                                |
| Date boundary conversion             | `packages/api/test/dates.test.ts`                                 |
| An API endpoint's behaviour          | `packages/api/test/smoke.test.ts`                                 |
| A table's columns/filters/selection  | `apps/web/test/tasks-table.test.tsx` (or the matching table test) |
| A URL adapter                        | `apps/web/test/tasks-url-state.test.ts`                           |
| A bulk-action config                 | `apps/web/test/tasks-bulk-actions.test.tsx`                       |
| A user flow across pages             | `apps/web/e2e/<flow>.spec.ts`                                     |
| A UI primitive's states              | its `.stories.tsx` and `.test.tsx` in `packages/ui`               |

## How component tests are wired

Vitest's default environment is **Node**, because most tests are pure logic.
A component test opts into a DOM with a file directive:

```ts
// @vitest-environment jsdom
```

Then it wraps the component in the minimum providers it needs:

```tsx
<MemoryRouter>            // useSearchParams / useNavigate
  <Refine dataProvider={fakeProvider} …>
    <I18nextProvider i18n={i18n}>
      <TasksTable currentUser={MEMBER} />
```

The test supplies a **fake data provider** rather than MSW, so it can control
rows and assert request shapes deterministically. This is why
`tasks-table.test.tsx` can test "a member cannot edit someone else's task"
without a running mock.

`apps/web/test/setup.ts` handles two jsdom gaps you do not need to repeat:

- `matchMedia` is unimplemented (used by the responsive pickers).
- jsdom performs no layout, so it gives the table scroll container and rows a
  synthetic height. The virtualizer still runs for real; it just has geometry
  to measure.

## How API smoke tests are wired

```ts
const server = setupServer(...handlers)
// login → get a token → fetch /api/...
```

- `handlers` is the Node composition: stateful handlers **plus** the
  OpenAPI-generated fallback.
- `resetDb()` runs before each case, so seed mutations do not leak.
- The process timezone is pinned to UTC so expected date instants are stable.
- Tests assert status codes, error `code`s, `x-total-count`, and Live-event
  publication.

This layer is the right place to prove an authorization rule, because it goes
through the same handlers the browser uses.

## How e2e tests survive virtualization

The table body virtualizes rows, so the DOM contains only a subset. E2E helpers
therefore avoid counting `<tr>` elements:

- `data-slot="table-row"` selects logical rows.
- `data-row-count` on the scroll container reports the page's logical count.
- `tableRows(page)`, `rowByText(page, …)`, `logicalRowCount(page)` wrap this.

If an e2e test looks like it is "missing rows", check whether it is counting DOM
nodes instead of using these helpers.

Playwright starts its own dev server (`pnpm --filter web dev`) and sets:

```ts
env: { VITE_MOCK_LIVE_ACTIVITY: "false", VITE_GOOGLE_CLIENT_ID: "" }
```

The first stops the simulator racing a test; the second keeps the suite on the
demo Google path even if the developer has a real client ID locally.

## Quality gates and what failures mean

| Command                      | A failure usually means                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `pnpm typecheck`             | Contract drift (types not regenerated), a missing translation key, or a broken import alias    |
| `pnpm lint`                  | A boundary violation (`packages/*` importing the app), unused code, or hooks rules             |
| `pnpm test`                  | A rule changed without updating its test — or the test caught you                              |
| `pnpm --filter web test:e2e` | A flow, accessibility expectation, or layout contract regressed                                |
| `pnpm perf`                  | A route exceeded its byte budget; budgets are re-ratcheted deliberately, not loosened casually |
| `pnpm build`                 | Type errors, then bundling (chunk split, aliases)                                              |

## The perf budgets in one paragraph

[ADR-0010](../../adr/0010-performance-measured-on-production-builds.md) measures
performance on **production builds**, not dev. `perf-budgets.json` sets per-route
JS/CSS ceilings; [ADR-0017](../../adr/0017-vendor-chunk-splitting.md) splits
vendor code by family for cache stability. When a feature legitimately grows a
route, the budget is **re-ratcheted from the measured build**, with the reason
recorded — as ADR-0027 did for Recharts on `/dashboard`. If a budget fails,
first find what leaked into the wrong chunk; do not raise the number to make the
red go away.

## Your win

For each change, you should name the **smallest** test that would fail if the
change were wrong:

- New role rule → `policy.test.ts`
- New endpoint validation → `smoke.test.ts`
- New table column/gating → the table's component test
- New user flow → one e2e spec

Then run the focused command first, the full suite before calling it done.

## Primary source

[Vitest: Test environment](https://vitest.dev/guide/environment) and
[Playwright: Best practices](https://playwright.dev/docs/best-practices). Then
read `packages/api/test/smoke.test.ts` top to bottom once — it is a compact tour
of the API contract.

**Next:** [0010 · Add a feature end to end](0010-add-a-feature-end-to-end.md) ·
**Reference:** [Commands](../reference/commands.md)

---

_Ask your teacher (the agent) to explain any failing test output with you._
