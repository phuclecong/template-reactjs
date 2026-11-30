# Password reset uses a single-use token, delivered through the mock store

**Status**: accepted

Password reset proves control of the account's email address without the current password. `POST /auth/forgot-password` always answers `202` for any well-formed address — known, unknown, or Deleted — so the endpoint cannot be used to discover accounts. `POST /auth/reset-password` consumes an opaque Reset token: valid for 30 minutes, single-use, and the only active token for that User, since a new request invalidates any earlier one. The contract describes email delivery, but this template ships no email transport, so the in-browser mock persists the pending token and the success screen — only when `VITE_API_URL` is unset — offers a link to `/reset-password`. A real-backend build never renders that affordance, and the documented `202` never carries the token.

## Considered Options

- **Return the token in the `202` body**: makes the demo work without a mock store, but puts a bearer secret in the contract handed to FastAPI and would leak in production. Rejected.
- **Console-only delivery**: fits ADR-0013's console-first stance, but makes the flow undiscoverable to anyone evaluating the template. Rejected.
- **A mock inbox page**: more faithful to email, but adds a whole surface for one demo affordance. Rejected.
- **No session revocation**: cheaper, but leaves existing sessions alive after the one flow where revocation matters most. Rejected.

## Consequences

- A successful reset bumps the User's password version, so every access and refresh token issued before the reset stops resolving. The authenticated Password change keeps its existing behavior; its contract description still claims revocation the mock does not implement, and this ADR does not widen that pre-existing gap.
- The mock token store is persisted, so a reset link also works when opened in a different tab.
- The Reset token travels in the URL query. Pathname-only analytics (ADR-0013) keeps it out of logs; call sites must not log the full URL.
- Builds with `VITE_API_URL` set contain no mock-link code path, keeping the production bundle free of the demo affordance.
