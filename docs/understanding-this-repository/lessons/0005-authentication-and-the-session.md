# 0005 · Authentication and the session

**Win for this lesson:** answer four questions confidently — where is the token,
why does a reload keep me signed in, why does closing the tab sign me out, and
why doesn't a wrong password on the Profile form log me out?

## Two layers, one job each

[ADR-0003](../../adr/0003-two-layer-auth.md) splits authorization in two:

| Layer            | What it does                                       | Where                                 |
| ---------------- | -------------------------------------------------- | ------------------------------------- |
| **Bearer token** | Authorises API calls                               | Sent by `httpClient` on every request |
| **Route guard**  | Hides authenticated pages from signed-out visitors | `ProtectedRoute` / `RedirectIfAuthed` |

The guard is convenience and UX. The API is the authority. Never add a
security-relevant rule only to the client — the mock and the future FastAPI
backend both enforce their own.

## Where the session lives

There is no server, so there is no signed httpOnly cookie. The session is:

```
inMemoryToken / inMemoryUser     ← the source of truth while the tab is open
sessionStorage["auth.session"]   ← a mirror so a reload survives
```

[`providers/auth-provider.ts`](../../../apps/web/src/providers/auth-provider.ts)
does this deliberately:

- **In memory:** every request reads `getAuthToken()`; nothing else can mutate
  it.
- **`sessionStorage`, not `localStorage`:** it is scoped to the tab and cleared
  when the tab closes. Closing the tab ends the session; reloading does not.
- **Read at module load:** `readPersistedSession()` restores the cached user and
  token before React mounts.
- **Strict validation:** a parsed session must contain an id, name, email, and a
  non-empty Role summary array. A session persisted before Role sets existed
  (scalar `roleId`) is rejected rather than coerced, so authorization is never
  derived from a stale claim. The visitor signs in again.

## What the provider implements

Refine calls these methods; that is the entire contract:

| Method           | Behaviour                                                                       |
| ---------------- | ------------------------------------------------------------------------------- |
| `login`          | Accepts `{ email, password }` or `{ idToken }`; both converge on `toAuthResult` |
| `register`       | Creates an account; `409` becomes "email already exists"                        |
| `forgotPassword` | `202` is success for any well-formed address (no account enumeration)           |
| `updatePassword` | Consumes a reset token; `204` clears the local session                          |
| `logout`         | Clears memory + storage, redirects to `/login`                                  |
| `check`          | `authenticated: true` iff an in-memory user exists                              |
| `getIdentity`    | Returns the cached `SessionUser`                                                |
| `getPermissions` | Returns the Role id array                                                       |
| `onError`        | Logs out **only** for `code === "unauthorized"`                                 |

### Why two login shapes converge

Password login and Google sign-in differ only in the request:

```ts
if (params.idToken) {
  const result = await googleLoginRequest(params.idToken)  // POST /auth/google
  return toAuthResult(result, i18n.t("google.failed"))
}
const result = await login(params.email, params.password)  // POST /auth/login
return toAuthResult(result, "Invalid email or password.")
```

`toAuthResult` is the single success path: store token + user, mirror to
`sessionStorage`, redirect to `/dashboard`. That is why the shell, reload, and
logout behave identically for both.

The transport is plain `fetch` in
[`utils/auth-client.ts`](../../../apps/web/src/utils/auth-client.ts) — not the
Refine data provider. It still calls `ensureMockWorker()` first, because a login
request before the worker exists would hit the SPA fallback and surface as a
misleading "wrong password".

### Google sign-in in three modes

[ADR-0025](../../adr/0025-google-sign-in-gis-id-tokens.md) explains the model:
Google proves identity; it grants no access by itself. The ID token is exchanged
for this app's access token.

| Configuration                         | What the user sees                                    |
| ------------------------------------- | ----------------------------------------------------- |
| `VITE_GOOGLE_CLIENT_ID` set           | Google's real button (Google Identity Services)       |
| client ID unset, `VITE_API_URL` unset | "Continue with Google (demo)" as `google@example.com` |
| client ID unset, `VITE_API_URL` set   | No Google UI; logs a dev warning                      |

The demo credential is excluded from real-backend builds at compile time. The
mock matches a returning Google identity by its stable **Google subject**, never
by email alone, and refuses to auto-link a Google sign-in to an existing
password account.

## Password change vs password reset

Both change a password; their trust models differ.

|                           | Password change | Password reset                    |
| ------------------------- | --------------- | --------------------------------- |
| Requires current password | Yes             | No                                |
| Authorisation             | Bearer token    | Single-use Reset token from email |
| Endpoint                  | `PUT /password` | `POST /auth/reset-password`       |
| Revokes old sessions      | No              | Yes — bumps `passwordVersion`     |

After a reset, every access and refresh token issued earlier fails verification
because its `passwordVersion` claim no longer matches. `resetPassword` marks the
reset token used, so it cannot be replayed.

### The subtle `onError` rule

```ts
const code = error?.response?.data?.code
if (code === "unauthorized") return { logout: true, redirectTo: "/login" }
return { logout: false }
```

A wrong _current password_ on the Profile form returns `401 invalid_credentials`.
That is a domain rejection, not an authentication failure. Logging out on every
401 would end the session whenever a user mistypes their password. Only the
session-level `unauthorized` code ends it.

## The route guards

```tsx
ProtectedRoute    // pending → skeleton; false → /login; true → <Outlet />
RedirectIfAuthed  // pending → skeleton; true → /dashboard; false → <Outlet />
```

They call `useIsAuthenticated()`, which wraps the provider's `check()`. The
skeleton while pending matters: a cold visitor sees a neutral frame, never a
blank page.

`/reset-password` is intentionally outside both guards, because an emailed link
must open in either state.

## Your win

You can now explain:

- **Where is the token?** In module memory, mirrored to `sessionStorage`.
- **Why does reload keep me in?** `readPersistedSession()` at module load.
- **Why does closing the tab sign me out?** `sessionStorage` is tab-scoped.
- **Why doesn't a wrong current password log me out?** `onError` only acts on
  `code === "unauthorized"`.
- **What does the route guard protect?** Navigation, not data.

## Primary source

[ADR-0003: Two-layer authorization](../../adr/0003-two-layer-auth.md) and
[ADR-0025: Google sign-in](../../adr/0025-google-sign-in-gis-id-tokens.md), then
the [Refine auth provider docs](https://refine.dev/docs/core/providers/auth-provider/).

**Next:** [0006 · Roles and access control](0006-roles-and-access-control.md)
· **Reference:** [Glossary](../reference/glossary.md)

---

_Ask your teacher (the agent) about any auth flow you want walked through._
