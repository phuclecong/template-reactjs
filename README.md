# React monorepo template

[Understanding this repository](./docs/understanding-this-repository/README.md)

A runnable reference app — a live Dashboard plus Tasks, Users, Roles, Profile,
and Settings pages — built on Refine + React Router 7 + React 19 + Vite +
TypeScript + Tailwind/shadcn. The backend is mocked from a contract-first
OpenAPI 3.0 spec via MSW, so the front end is fully functional today and the
spec hands off to FastAPI later. It demonstrates a reusable component system,
role-based access control with additive Role sets (an Administrator is a User
holding the `admin` System Role), Google sign-in and password reset, i18n
(en/vi with currency formatting), tables with debounced search, WCAG 2.2 AA
accessibility, and a full test harness (Vitest + Playwright + Storybook).

## Project structure

```bash
├── apps/
│   └── web/                  # Refine + React Router 7 app (Vite SPA)
├── packages/
│   ├── ui/                   # Shared shadcn/ui components + Storybook
│   ├── shared-lib/           # Shared table shell (React Router-coupled), bulk-action lifecycle, URL/filter helpers + controls
│   ├── api/                  # OpenAPI 3.0 contract + MSW-backed mock API
│   ├── date-utils/           # Shared local-day ↔ UTC-instant date helpers
│   ├── eslint-config/        # Shared ESLint configs (base, react-internal)
│   └── typescript-config/    # Shared tsconfig presets (base, react-library)
├── docs/
│   ├── adr/                  # Architecture decision records
│   ├── agents/               # Agent-facing workflow docs (issues, triage, domain)
│   └── deployment.md         # Vercel deployment guide
├── package.json
├── pnpm-workspace.yaml
└── ...
```

## Up and running

1. Install dependencies and start the dev server

```bash
pnpm i
pnpm dev
```

2. Open the app at http://localhost:5173/

3. Log in with a demo account

| Email                | Password     | Role(s)             |
| -------------------- | ------------ | ------------------- |
| `admin@example.com`  | `adminpass`  | `admin`             |
| `member@example.com` | `memberpass` | `member`            |
| `bob@example.com`    | `bobpass`    | `member`, `manager` |

## Commands

| Command                | Description                                 |
| ---------------------- | ------------------------------------------- |
| `pnpm install`         | Install dependencies for all workspaces.    |
| `pnpm dev`             | Start the `apps/web` Vite dev server.       |
| `pnpm build`           | Build `apps/web` for production.            |
| `pnpm lint`            | Run linting across the monorepo.            |
| `pnpm typecheck`       | Run type-checking across the monorepo.      |
| `pnpm test`            | Run Vitest unit tests.                      |
| `pnpm test:e2e`        | Run Playwright end-to-end tests.            |
| `pnpm test:e2eui`      | Run Playwright end-to-end tests in UI mode. |
| `pnpm format`          | Format the monorepo with Prettier.          |
| `pnpm storybook`       | Start Storybook for `packages/ui`.          |
| `pnpm build-storybook` | Build the static Storybook.                 |
| `pnpm perf`            | Run the performance budgets.                |
| `pnpm view-openapi`    | View the OpenAPI 3.0 contract.              |

## The app

[`apps/web`](./apps/web/) is the user-facing SPA: a live Task summary plus
Tasks, Users, Roles, Profile, and Settings pages. See
[`apps/web/README.md`](./apps/web/README.md) for its layout, routing, auth,
i18n, live updates, and command reference.

## Design system

[`packages/ui`](./packages/ui/) holds domain-agnostic primitives (Button,
Dialog, Field, Sidebar, Table, …) built on Base UI + Tailwind, with Storybook.
See [`packages/ui/README.md`](./packages/ui/README.md).

## Mock API

[`packages/api`](./packages/api/) is the contract-first mock API layer:
`openapi.yaml` is the source of truth, compiled to MSW handlers and generated
TypeScript types. See [`packages/api/README.md`](./packages/api/README.md).

## Deployment

See [`docs/deployment.md`](./docs/deployment.md).
