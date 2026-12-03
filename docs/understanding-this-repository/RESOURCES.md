# Repository Understanding — Resources

Trust order for this workspace: **the repository itself** (code, ADRs,
`GLOSSARY.md`) first, then the official documentation of each library. Avoid
blog posts and AI summaries when a primary source exists.

## Knowledge

### The repository (primary)

- [`README.md`](../../README.md) — the ten-minute overview: stack, structure,
  demo accounts, commands.
- [`GLOSSARY.md`](../../GLOSSARY.md) — the project's own vocabulary. Use its
  terms ("Task", "Role set", "Bulk action", "Live event") exactly.
- [`apps/web/README.md`](../../apps/web/README.md) — routes, providers, auth,
  i18n, mock-vs-real backend. The most useful single document after this course.
- [`packages/api/README.md`](../../packages/api/README.md) — contract-first
  workflow, API surface, and the browser-safe / Node-safe split.
- [`packages/shared-lib/README.md`](../../packages/shared-lib/README.md) — the
  table shell and bulk-action lifecycle.
- [`packages/ui/README.md`](../../packages/ui/README.md) — the design system,
  shadcn vendoring rules, Storybook.
- [`docs/adr/`](../adr/) — 27 architecture decision records. Read the one an
  unfamiliar pattern cites; ADRs explain _why_, which the code cannot.
- [`docs/architecture-review/`](../architecture-review/) — a dated review
  that names the duplicated code the shared packages later removed. Useful
  history, not current truth.

### The stack (official docs)

- [Refine: core concepts](https://refine.dev/docs/core/) — providers, resources,
  `useList`, `useTable`, `useCustomMutation`, `useInvalidate`,
  `useSubscription`. Use for: any `use*` hook imported from `@refinedev/*`.
- [Refine: data provider](https://refine.dev/docs/core/providers/data-provider/)
  — the method contract `simple-rest` implements. Use for: why a request looks
  the way it does.
- [React Router](https://reactrouter.com/) — `BrowserRouter`, nested routes,
  `Outlet`, `Navigate`, `useSearchParams`. Use for: anything under
  `apps/web/src/routes/`.
- [TanStack Query](https://tanstack.com/query/latest/docs/framework/react/overview)
  — caching, `staleTime`, `invalidateQueries`. Refine wraps it; the Dashboard
  uses `useQueryClient` directly.
- [TanStack Table](https://tanstack.com/table/latest/docs/framework/react/guide/column-defs) —
  `ColumnDef`, row models, row selection. Use for: the `columns` arrays and
  `reactTable`.
- [MSW: mocking REST](https://mswjs.io/docs/) and
  [MSW: handling responses](https://mswjs.io/docs/basics/response-resolver) —
  `http.get`, `HttpResponse`. Use for: every `http.*` handler in
  `packages/api/src/data-handlers.ts`.
- [MSW: Server-Sent Events](https://mswjs.io/docs/api/sse) — `sse()` used by
  `live-handlers.ts`.
- [OpenAPI 3.0 specification](https://spec.openapis.org/oas/v3.0.3) and
  [openapi-typescript](https://openapi-ts.dev/) — the contract and type
  generation. Use for: `packages/api/openapi.yaml` and
  `src/generated/api.d.ts`.
- [Zod](https://zod.dev/) — record/request schemas in
  `packages/api/src/schemas.ts` and form resolvers.
- [Vite](https://vite.dev/guide/) — env vars (`import.meta.env`), aliases,
  dynamic imports, build config. Use for: `vite.config.ts` and
  `src/utils/mock-worker.ts`.
- [pnpm workspaces](https://pnpm.io/workspaces) — `workspace:*`, `--filter`,
  the symlinked package layout.
- [Turborepo](https://turborepo.com/docs) — task graph in `turbo.json`,
  `dependsOn`, caching.
- [Vitest](https://vitest.dev/guide/) — unit tests. Use for: `test/*.test.ts(x)`
  and package tests.
- [Playwright](https://playwright.dev/docs/intro) — e2e specs and the
  `webServer` config.
- [Storybook](https://storybook.js.org/docs/writing-stories) — stories and
  `play` functions. Use for: the UI primitive catalogue in `packages/ui`.

## Wisdom (Communities)

- [Refine Discord](https://discord.gg/refine) — the maintainers and heavy users.
  Use for: provider behaviour that the docs leave ambiguous.
- [MSW GitHub Discussions](https://github.com/mswjs/msw/discussions) — use for:
  handler ordering, `sse()`, Node-vs-browser pitfalls.
- [TanStack Discord](https://discord.com/invite/tanstack) — query/table
  questions with maintainers present.
- [Reactiflux](https://www.reactiflux.com/) — general React/TypeScript help;
  good for reviewing your own reasoning before asking the team.
- [Playwright Discord](https://discord.gg/playwright) — flaky-test diagnosis.

## Gaps

- No internal onboarding video or architecture talk exists in the repo; this
  course fills that role.
- The future FastAPI backend is not available, so "what the real backend will
  do differently" can only be answered by the ADRs and `openapi.yaml`.
