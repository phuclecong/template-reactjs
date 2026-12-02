# Deployment

This repository is a Turborepo monorepo whose deployable unit is the `apps/web`
React (Vite) SPA (with `@workspace/ui`, `@workspace/api`,
`@workspace/shared-lib`, and `@workspace/date-utils` as workspace packages).

> **Status:** no production environment is provisioned in this repository, and
> none is created by the tooling. This document describes how to deploy
> `apps/web` to [Vercel](https://vercel.com) when a host is set up. CI (see
> [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) runs lint,
> typecheck, unit tests, build, Storybook interaction tests, performance
> budgets, and Playwright e2e on every PR, but does **not** deploy.

## Target

Deploy only `apps/web` as a static SPA. Vite emits a `dist/` directory of
static assets. Configure the project with:

- **Root directory:** `apps/web`
- **Build command:** `pnpm --filter web build` (runs `tsc -b && vite build`)
- **Output directory:** `dist`

The app is a pure client-side SPA, so it needs a SPA fallback (every route →
`index.html`). `apps/web/vercel.json` already sets this up:

```json
{
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```

## Environment variables

| Variable                  | Required | Purpose                                                                                                                                                                                                                    |
| ------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VITE_API_URL`            | optional | Real backend origin, including its prefix (the contract advertises `/api/v1`). When set, the app calls it directly (CORS must be enabled on the backend); when unset, the in-browser MSW mock serves the API at `/api`.    |
| `VITE_GOOGLE_CLIENT_ID`   | optional | Public Google OAuth client ID for Google sign-in. When set, the app renders Google's real button; when unset, mock mode shows a demo identity and a real-backend build hides Google sign-in. No client secret is involved. |
| `VITE_MOCK_LIVE_ACTIVITY` | optional | Mock-mode only. Set to `false` to stop the simulated Task activity loop behind `/api/events` (the e2e suite does this and drives the mutation itself). Ignored when `VITE_API_URL` is set.                                 |

## Steps

1. Import the repository into Vercel.
2. Set **Root Directory** to `apps/web`.
3. (Optional) Add `VITE_API_URL` to point at a real backend; omit it to keep the
   in-browser mock.
4. (Optional) Set `VITE_GOOGLE_CLIENT_ID` to enable real Google sign-in; see
   [Google sign-in](#google-sign-in).
5. Deploy — the SPA fallback in `vercel.json` is already committed.

## Mock mode vs. real backend

- **Mock mode** (`VITE_API_URL` unset): the browser runs an MSW worker that
  intercepts `/api/*`, and auth calls `@workspace/api` in-process. Nothing
  external is needed.
- **Real backend** (`VITE_API_URL` set): the app calls the backend origin
  directly, so the backend must allow the app's origin via CORS (see the
  FastAPI backend's `CORS_ORIGINS` setting). Since a static host cannot run a
  server or a dev proxy in production, CORS is required for real-backend mode.

## Google sign-in

Google sign-in has three configurations:

| `VITE_GOOGLE_CLIENT_ID` | `VITE_API_URL` | Behaviour                                                                                                                                                                                                           |
| ----------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| set                     | any            | Google's real button via Google Identity Services. With the real backend, FastAPI verifies the ID token; with the mock, the browser mock decodes it without signature verification (it is not a security boundary). |
| unset                   | unset          | A clearly labelled "Continue with Google (demo)" button signs in as the fixed demo identity `google@example.com`. No Google Cloud project is needed.                                                                |
| unset                   | set            | No Google UI is rendered; a warning is logged in development so a real-backend deployment does not show a control that cannot work.                                                                                 |

To enable real Google sign-in:

1. In the Google Cloud Console, select or create a project and configure the
   OAuth consent screen.
2. Create an **OAuth 2.0 Client ID** of type **Web application**. No client
   secret is needed: the SPA uses the Google Identity Services ID-token flow.
3. Add **Authorized JavaScript origins** for every origin that serves the app —
   for example `http://localhost:5173` for local development and
   `https://your-app.vercel.app` for the deployment. Origins include scheme,
   host, and port, with no path.
4. Set `VITE_GOOGLE_CLIENT_ID` in the build environment (for example, the Vercel
   project's environment variables) and rebuild. Vite inlines the value at build
   time.
5. Ensure the backend verifies the ID token's signature, its `aud` claim against
   the client ID, `iss`, `exp`, and `email_verified` before it starts a session.

The backend side of this flow — verifying the ID token and exchanging it for
the application's own Access token — is specified in `POST /auth/google` in
[`packages/api/openapi.yaml`](../packages/api/openapi.yaml) and in
[ADR-0025](adr/0025-google-sign-in-gis-id-tokens.md).

The client ID is public and safe to ship in the bundle. Never put the client
secret in the SPA. See
[ADR-0025](adr/0025-google-sign-in-gis-id-tokens.md) for the wider decision.
