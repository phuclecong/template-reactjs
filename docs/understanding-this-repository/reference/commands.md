# Commands & quality gates

Run from the repository root unless noted. `pnpm --filter <name> <script>`
runs one workspace's script.

## Everyday loop

| Command             | What it does                                          |
| ------------------- | ----------------------------------------------------- |
| `pnpm i`            | Install every workspace.                              |
| `pnpm dev`          | Start `apps/web` with Vite at http://localhost:5173.  |
| `pnpm build`        | `turbo build` — type-check then production build.     |
| `pnpm lint`         | ESLint across workspaces.                             |
| `pnpm typecheck`    | `tsc -b` / `tsc --noEmit` across workspaces.          |
| `pnpm format`       | Prettier write.                                       |
| `pnpm test`         | Vitest unit tests across workspaces.                  |
| `pnpm test:e2e`     | Playwright e2e (starts its own dev server).           |
| `pnpm test:e2eui`   | Playwright in UI mode.                                |
| `pnpm storybook`    | Storybook for `packages/ui` at http://localhost:6006. |
| `pnpm perf`         | Lighthouse/performance budgets for the built app.     |
| `pnpm view-openapi` | Open the contract in Swagger UI.                      |

## Focused commands

```bash
pnpm --filter web dev
pnpm --filter web test
pnpm --filter web typecheck
pnpm --filter web lint
pnpm --filter @workspace/api test
pnpm --filter @workspace/shared-lib test
pnpm --filter @workspace/api generate:types   # after editing openapi.yaml
```

## Test layout

| Layer            | Location                                       | Tool                         |
| ---------------- | ---------------------------------------------- | ---------------------------- |
| Unit / component | `apps/web/test/**/*.test.ts(x)`                | Vitest + Testing Library     |
| Package unit     | `packages/*/test/`, `packages/*/src/*.test.ts` | Vitest                       |
| End-to-end       | `apps/web/e2e/*.spec.ts`                       | Playwright (Chromium)        |
| UI catalogue     | `packages/ui/src/components/*.stories.tsx`     | Storybook                    |
| Performance      | `apps/web/scripts/perf/`, `perf-budgets.json`  | Lighthouse CI + node scripts |

## Environment variables

| Variable                  | Effect                                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `VITE_API_URL`            | Set → call that real backend directly; unset → use the in-browser `/api` mock.                             |
| `VITE_GOOGLE_CLIENT_ID`   | Set → real Google Identity Services button; unset → demo button (mock mode) or hidden (real-backend mode). |
| `VITE_MOCK_LIVE_ACTIVITY` | `"false"` disables the mock's simulated live traffic. Playwright sets this.                                |

`VITE_*` values are read at build time by Vite. That is why the mock-worker
loader tests `import.meta.env.VITE_API_URL` inline — it lets a real-backend
build drop the mock code entirely.

## Demo accounts

| Email                | Password     | Roles               |
| -------------------- | ------------ | ------------------- |
| `admin@example.com`  | `adminpass`  | `admin`             |
| `member@example.com` | `memberpass` | `member`            |
| `bob@example.com`    | `bobpass`    | `member`, `manager` |

## Before you call a change done

1. `pnpm typecheck` — catches contract drift and stale imports.
2. `pnpm lint` — catches boundary violations (`packages/*` importing the app).
3. `pnpm test` — the targeted unit suites, then the whole set.
4. `pnpm --filter web test:e2e -- <spec>` — only for the flow you touched.
5. If you edited `openapi.yaml`: `pnpm --filter @workspace/api generate:types`.
6. If you added user-facing text: both `en.ts` and `vi.ts`.
