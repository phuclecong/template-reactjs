# Self-service profile edits use PATCH /users/me

**Status**: accepted

The API's only User writes were an Administrator's Role assignment and delete; Edit Profile adds the first write a member makes to their own record. A User's name is updated through a new `PATCH /users/me` — name only, with email presented read-only — instead of widening `PATCH /users/{id}`, so the self-service surface cannot be stretched into editing other Users and the OpenAPI contract handed to FastAPI keeps own-profile writes separate from admin User administration.

## Consequences

- Changing email later is a deliberate contract change, not an accidental member write.
- The shell and sidebar render Refine's cached identity, so a successful save replaces the in-memory session User and invalidates the auth store rather than re-authenticating.
