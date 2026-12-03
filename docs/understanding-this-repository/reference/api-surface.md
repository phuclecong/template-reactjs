# API surface (mock contract)

The authoritative source is
[`packages/api/openapi.yaml`](../../../packages/api/openapi.yaml). This page is a
fast index; if it disagrees with the spec, the spec wins.

The browser mock mounts everything under `/api`. The OpenAPI `servers` entry
advertises `/api/v1` for the future real backend. All routes require
`Authorization: Bearer <access token>` unless marked public.

## Auth

| Method | Path                    | Notes                                                                                     |
| ------ | ----------------------- | ----------------------------------------------------------------------------------------- |
| POST   | `/auth/register`        | `201`; `409 email_taken` on duplicate                                                     |
| POST   | `/auth/login`           | `200` + `{ accessToken, refreshToken, user }`; `401 invalid_credentials`                  |
| POST   | `/auth/google`          | Exchanges a Google ID token; `409 email_taken` if the email belongs to a password account |
| POST   | `/auth/refresh`         | Exchanges a refresh token; fails after a password reset                                   |
| POST   | `/auth/logout`          | `204`                                                                                     |
| POST   | `/auth/forgot-password` | Always `202` for a well-formed address; body is empty                                     |
| POST   | `/auth/reset-password`  | `204` on success; `400 invalid_token` otherwise                                           |

## Users

| Method | Path               | Access                                                                                                      |
| ------ | ------------------ | ----------------------------------------------------------------------------------------------------------- |
| GET    | `/users`           | Any authenticated User; supports `q`, `roleId`, `_start`, `_end`, `_sort`, `_order`; `x-total-count` header |
| GET    | `/users/me`        | Caller's Profile                                                                                            |
| PATCH  | `/users/me`        | Update own name                                                                                             |
| PUT    | `/users/:id/roles` | Administrator; replaces the whole Role set with `{ roleIds }`                                               |
| DELETE | `/users/:id`       | Administrator                                                                                               |

Role-set rejection codes: `empty_roles`, `duplicate_roles`, `unknown_role`,
`inactive_role`, `last_administrator`.

## Tasks

| Method | Path            | Access                                                  |
| ------ | --------------- | ------------------------------------------------------- |
| GET    | `/tasks`        | Any authenticated User; filters below                   |
| GET    | `/tasks/:id`    | Any authenticated User                                  |
| POST   | `/tasks`        | Any authenticated User; defaults assignee to caller     |
| PATCH  | `/tasks/bulk`   | Any authenticated User; members only their own rows     |
| POST   | `/tasks/import` | Administrator; `{ dryRun, rows }`                       |
| GET    | `/tasks/export` | Any authenticated User; returns CSV of the current view |
| PATCH  | `/tasks/:id`    | Owner or Administrator                                  |
| DELETE | `/tasks/:id`    | Owner or Administrator                                  |

`GET /tasks` accepts `q`, `status`, `priority`, `assigneeId` (or the literal
`"unassigned"`), `dueDate_gte`, `dueDate_lte`, `_start`, `_end`, `_sort`,
`_order`. Multi-value filters are sent as repeated params
(`?status=todo&status=done`); within one field values are OR-ed, across fields
they are AND-ed. (The **browser** URL uses a single comma-joined `status`
value; the table's filter builder expands it back into an `in` array before the
request.) Sortable fields: `title`, `status`, `priority`, `dueDate`. Response
includes `x-total-count`.

Bulk response: `{ updated, failed: [{ id, reason }] }`.
Import apply response: `{ results, summary: { created, updated, failed } }`.
Import row-failure reasons: `duplicate_id`, `not_found`, `invalid_title`,
`invalid_status`, `invalid_priority`, `unknown_assignee`, `invalid_due_date`.
Import request limits: 5 MB / 5,000 rows.

## Roles

| Method | Path                 | Access                                                                                                                                            |
| ------ | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/roles`             | Any authenticated User; `title_like`, `description_like`, `status`, `createdAt_gte/lte`, `updatedAt_gte/lte`, `_start`, `_end`, `_sort`, `_order` |
| GET    | `/roles/:id`         | Any authenticated User                                                                                                                            |
| POST   | `/roles`             | Administrator                                                                                                                                     |
| PATCH  | `/roles/bulk`        | Administrator; description/status only                                                                                                            |
| POST   | `/roles/bulk-delete` | Administrator                                                                                                                                     |
| PATCH  | `/roles/:id`         | Administrator                                                                                                                                     |
| DELETE | `/roles/:id`         | Administrator; System Roles protected                                                                                                             |

Role rejection codes: `duplicate_title`, `system_role`, `referenced`
(a Role held by a User cannot be deleted), `not_found`.

## Dashboard & realtime

| Method | Path                                             | Notes                                                   |
| ------ | ------------------------------------------------ | ------------------------------------------------------- |
| GET    | `/dashboard/summary`                             | Totals, status/priority/assignee buckets, `generatedAt` |
| GET    | `/events?channel=resources/tasks&access_token=…` | SSE stream of Live events                               |

SSE frames are `live` events whose JSON payload is
`{ channel, type, payload: { ids }, date }`. The client uses them as an
invalidation signal, not as data.

## Password

| Method | Path        | Notes                                                                                 |
| ------ | ----------- | ------------------------------------------------------------------------------------- |
| PUT    | `/password` | Authenticated; `{ currentPassword, newPassword }`; `401 invalid_credentials` if wrong |

A password reset bumps the User's `passwordVersion`, which invalidates every
access and refresh token issued before it.

## Error body shape

```json
{ "code": "stable_machine_code", "message": "Human-readable sentence." }
```

`code` is what callers branch on; `message` is safe to show when no translated
copy exists. `apps/web/src/utils/http-error.ts` exposes `errorCode` and
`describeError` for this.
