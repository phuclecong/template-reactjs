# 0002 · The workspace tour

**Win for this lesson:** given any file, say which workspace it belongs to and
what it is allowed to import.

## One repo, many packages

This is a **pnpm workspace** orchestrated by **Turborepo**. There is one Git
repository and one lockfile, but several packages that are installed and built
together.

```text
template-reactjs/
├── apps/
│   └── web/                 # the React SPA — the only runnable app
├── packages/
│   ├── api/                 # contract + mock backend + shared API logic
│   ├── ui/                  # shadcn/Base UI primitives + Storybook
│   ├── shared-lib/          # table shell, URL adapters, bulk lifecycle
│   ├── date-utils/          # local-day ↔ UTC-instant helpers
│   ├── eslint-config/       # shared lint rules
│   └── typescript-config/   # shared tsconfig presets
├── docs/
│   ├── adr/                 # why decisions were made
│   ├── agents/              # agent workflow docs
│   └── understanding-this-repository/  # ← you are here
├── pnpm-workspace.yaml      # which folders are packages
├── turbo.json               # task graph (build, lint, test…)
└── package.json             # root scripts only
```

`pnpm-workspace.yaml` is the membership list:

```yaml
packages:
  - "apps/*"
  - "packages/*"
```

`package.json` at the root does not contain app code. Its scripts delegate:

```json
{ "dev": "turbo dev", "test": "turbo test", "lint": "turbo lint" }
```

**Turborepo** reads `turbo.json` to know that `build` depends on dependencies'
builds (`dependsOn: ["^build"]`), so building `web` builds the packages it
imports first, and caches the results.

## The package that runs

`apps/web` is the SPA. It owns everything domain-specific: routes, feature
slices, Refine providers, auth transport, translations, observability. Its
`package.json` name is `web`, so filter commands use `--filter web`.

Its entry path is:

```text
index.html → src/main.tsx → src/App.tsx → src/providers/index.tsx
```

The next lesson follows that path.

## The packages that are shared

Each has an `exports` map in `package.json`. Only those subpaths are public API;
deep imports are a smell.

| Package                        | Import it as                                                        | What it owns                              | Key rule                                                   |
| ------------------------------ | ------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------- |
| `@workspace/ui`                | `@workspace/ui/components/button`                                   | Presentational primitives                 | Domain-agnostic; vendored shadcn files are not edited      |
| `@workspace/shared-lib`        | `@workspace/shared-lib/hooks`                                       | Table shell, URL adapters, bulk lifecycle | May use React Router/Refine, but knows no Task/User domain |
| `@workspace/api`               | `@workspace/api/schemas`, `/service`, `/data-handlers`, `/contract` | Contract, schemas, mock, policy           | Browser-safe subpaths must stay browser-safe               |
| `@workspace/date-utils`        | `@workspace/date-utils`                                             | Date boundary conversion                  | Dependency-free                                            |
| `@workspace/eslint-config`     | —                                                                   | Lint rules                                | Config only                                                |
| `@workspace/typescript-config` | —                                                                   | tsconfig presets                          | Config only                                                |

### Why `workspace:*`

In `apps/web/package.json`:

```json
"@workspace/api": "workspace:*"
```

pnpm symlinks the local package into `apps/web/node_modules/@workspace/api`
instead of downloading it. That is why a source change in `packages/api` is
visible to the app immediately during `pnpm dev`. It is also why
`apps/web/node_modules/@refinedev/core` exists separately — packages are
installed per workspace, and the task told you to search the web workspace's
barrel.

## Import boundaries (the one rule to memorise)

```
apps/web ──► packages/*          ✅
packages/* ──► apps/web          ❌
packages/ui ──► domain concepts  ❌
packages/shared-lib ──► domain   ❌
```

The boundaries are enforced, not aspirational:

- ESLint `no-restricted-imports` in `packages/ui/eslint.config.js` and
  `packages/shared-lib/eslint.config.js`.
- The `@/` alias is defined **only** in `apps/web/vite.config.ts` and
  `apps/web/vitest.config.ts`, so `@/...` cannot resolve from a package.
- CI runs `pnpm lint` and `pnpm typecheck` across all workspaces.

Two alias systems coexist, and mixing them up is a common beginner error:

| Alias                    | Resolves to                      | Usable in       |
| ------------------------ | -------------------------------- | --------------- |
| `@/utils/http-client`    | `apps/web/src/utils/http-client` | `apps/web` only |
| `@workspace/api/service` | the package's `exports` entry    | any workspace   |

Inside `apps/web` you will see **both**: `"@/pages/tasks"` for app-local code,
`"@workspace/ui/components/button"` for a shared primitive. That is correct.

## Where to run what

- Start the app: `pnpm dev` at the root, or `pnpm --filter web dev`.
- Package-only test: `pnpm --filter @workspace/api test`.
- Regenerate types: `pnpm --filter @workspace/api generate:types`.
- Full gate: `pnpm lint && pnpm typecheck && pnpm test`.

You do not need to `cd` into a package; `--filter` selects it. Running `pnpm
install` from the root installs every workspace.

## A note on the two `node_modules`

You will find `node_modules` at the root and under `apps/web`. pnpm's store
deduplicates the files on disk, but each workspace gets its own tree. When a
tool says "search the installed package", search the workspace that imports it
(`apps/web/node_modules/...`), not the root.

## Your win

Pick three files and classify them:

| File                                               | Workspace               | May import                                           |
| -------------------------------------------------- | ----------------------- | ---------------------------------------------------- |
| `packages/ui/src/components/button.tsx`            | `@workspace/ui`         | React, Base UI, Tailwind helpers — no app, no domain |
| `packages/shared-lib/src/hooks/use-table-shell.ts` | `@workspace/shared-lib` | Refine, React Router, ui, api enums — no `apps/web`  |
| `apps/web/src/pages/tasks/index.tsx`               | `apps/web`              | anything in the monorepo                             |

If that table feels obvious, you have the boundary model.

## Primary source

[pnpm: Workspaces](https://pnpm.io/workspaces) — read the "Workspace protocol"
and "Filtering" sections. Then skim
[`turbo.json`](../../../turbo.json) and each package's `package.json`
`exports` map: they are the real table of contents for the shared code.

**Next:** [0003 · Boot, routes, and the first render](0003-boot-and-routes.md) ·
**Reference:** [Where does this go?](../reference/where-does-this-go.md)

---

_Ask your teacher (the agent) whenever a boundary or an import puzzles you._
