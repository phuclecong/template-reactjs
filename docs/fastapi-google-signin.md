# FastAPI Google sign-in checklist

Hand-off checklist for implementing `POST /auth/google` in the external
FastAPI backend, derived from the finalized OpenAPI contract. Background:

- Decision: [ADR-0025](adr/0025-google-sign-in-gis-id-tokens.md)
- Parent spec: [#124](https://github.com/phuclecong/template-reactjs/issues/124)

The endpoint accepts `{ "idToken": "<string>" }` and answers `200` with the same
`AuthResponse` shape (`accessToken`, `refreshToken`, `user`) as password login
and registration.

## ID-token verification

- [ ] Verify every ID token **server-side**. The SPA's mock decode is not a
      security boundary; the OpenAPI contract is the authority.
- [ ] Fetch Google's published JWKS (for example
      `https://www.googleapis.com/oauth2/v3/certs`) and verify the RS256
      signature, selecting the key by the token header's `kid` and tolerating
      key rotation. Reject a token whose signature does not verify.
- [ ] Verify `aud` equals the public OAuth client ID — the same value the SPA
      ships as `VITE_GOOGLE_CLIENT_ID`. Reject any other audience.
- [ ] Verify `iss` is Google's issuer: `accounts.google.com` or
      `https://accounts.google.com`. Reject any other issuer.
- [ ] Verify `exp` is in the future (allow only a small clock skew) and reject
      expired tokens. Confirm `iat` is not implausibly in the future.
- [ ] Require `email_verified === true`; refuse an unverified address.
- [ ] Require the `sub`, `email`, and `name` claims. Refuse a token that is
      missing any of them.

## Account model

- [ ] Store the Google subject (`sub`) on the User, in a column with a unique
      constraint. Never expose it in any API response or in the User contract.
- [ ] Make the password nullable; a User may hold both a Google subject and a
      password.
- [ ] On the first verified Google identity, provision a User with:
      the Member Role, a lowercased email, the Google-provided name, no
      password, and normal audit timestamps.
- [ ] Respond `200` for both a newly provisioned and a returning User — no
      `201` distinction.
- [ ] Match an existing User by Google subject first. On a match, issue tokens
      and leave the User's name, email, and Role set untouched, so an edited
      name and an Administrator Role-set change survive later sign-ins.
- [ ] If no subject matches but the normalized email belongs to a live User,
      return `409 email_taken`. Never auto-link a password account to a Google
      identity.
- [ ] A Deleted User no longer resolves by Google subject; a later Google
      sign-in provisions a brand-new User with a new id, matching the register
      contract's Deleted-email behaviour.
- [ ] Derive `hasPassword` from whether the stored password is non-null, and
      include it on **every** User projection: `AuthResponse.user`,
      `GET /users/me`, `PATCH /users/me`, `GET /users`, and the Role-set
      update response.

## Password semantics for Google-only Users

- [ ] Password sign-in (`POST /auth/login`) rejects a User with no password
      with the generic invalid-credentials error; do not reveal that the
      account has no password.
- [ ] Password change (`PUT /password`) cannot succeed for a User with no
      password: the current-password check has nothing to verify.
- [ ] Password reset (forgot / reset token) may set a **first** password. The
      reset must revoke sessions issued before it (password-version semantics),
      and the next profile read reports `hasPassword: true`.
- [ ] After that, both Google sign-in and password sign-in work, and password
      change becomes available.

## Errors, transport, and CORS

| Status | Code                   | When to return                                                                                                                             |
| ------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `400`  | `invalid_request`      | `idToken` is missing or is not a string.                                                                                                   |
| `401`  | `invalid_google_token` | The token cannot be decoded, lacks a required claim, is expired, fails signature / `aud` / `iss` verification, or has an unverified email. |
| `409`  | `email_taken`          | The verified Google email belongs to a live User with a password; no session is started.                                                   |
| `429`  | `too_many_requests`    | Rate limiting, for parity with the other auth operations.                                                                                  |

- [ ] Keep the error body shape consistent with the rest of the auth API: the
      existing problem-style object with a stable machine-readable `code`.
- [ ] Enable CORS for the SPA origin(s) that call the API, including preflight
      for a JSON `POST`. Authentication uses a bearer Access token in the
      `Authorization` header, with no cookie.
