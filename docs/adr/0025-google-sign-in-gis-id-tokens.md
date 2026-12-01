# Google sign-in uses GIS ID tokens and never auto-links

**Status**: accepted

Google sign-in is the template's first Federated login. The SPA has no server runtime (ADR-0003), so Google Identity Services hands the browser an ID token, which `POST /auth/google` exchanges for the application's own Access token. A first sign-in from a verified Google identity provisions a User with the Member Role; returning sign-ins are matched on the Google subject stored on the User, never on email. If the Google email belongs to an existing User with a password, the operation answers `409` instead of linking, because registration does not verify email ownership and auto-linking would let a pre-registered address capture the real owner's Google sign-in. Google-only Users have a nullable password; Forgot password may set one, and the User contract exposes `hasPassword` so the Profile only offers password change when a password exists.

## Considered Options

- **Authorization-code flow with a redirect and server-side exchange**: more standard OAuth, but needs a callback route, state/PKCE handling, and a server-held secret — much more surface than the template needs. Rejected.
- **Auto-link a Google identity to an existing User with the same verified email**: friendlier, but unsafe while registration does not verify email ownership. Rejected.
- **A generic provider abstraction** (provider plus external id, or a separate identities collection): one provider is in scope, and a nullable `googleSub` on the User is enough. Rejected.
- **A mock-only simulated flow**: would make the template look complete without being a real integration. Rejected; the real GIS path is implemented, with a mock-only demo credential for zero-config evaluation.

## Consequences

- The mock is not a security boundary: it trusts a decoded token. The OpenAPI description is the authority for FastAPI, which must verify signature, `aud`, `iss`, `exp`, and `email_verified`.
- `hasPassword` becomes part of the public User contract; the Google subject never does.
- A User may hold both a Google subject and a password. Neither unlinking nor an explicit linking flow exists yet.
- The demo credential is gated on a compile-time `VITE_API_URL` read, so real-backend builds contain no demo path (ADR-0024 precedent).
- Enabling real Google sign-in requires a public `VITE_GOOGLE_CLIENT_ID` and the app origin under Google's authorized JavaScript origins; no client secret is involved.
- Users are hard-deleted, so a later Google sign-in provisions a new User, matching the register contract's Deleted-email behavior.
