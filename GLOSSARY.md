# Template React.js

A reusable starter for an authenticated dashboard. "Task" and "User" are the canonical example entities used to demonstrate the full stack: a contract-first API, a mocked backend, role-based access control, i18n, and performance patterns.

## Language

**App shell**:
The persistent frame around every authenticated page: navigation, identity, and the content outlet.
_Avoid_: Dashboard (for this sense), layout, chrome

**Dashboard**:
A Custom Page that summarizes Task activity and is seeded as the Home Page.
_Avoid_: Overview, home, admin panel

**Task**:
A unit of work tracked in the application: a title, an optional description, a lifecycle status, an optional priority, an assignee, and an optional due date.
_Avoid_: Item, job, ticket

**User**:
A person with an account in the application. Every User holds one or more Roles.
_Avoid_: Account, member

**Profile**:
The authenticated User's own identity on the profile page: an editable name, with email and every held Role presented read-only. A User edits only their own Profile; an Administrator changes another User's Role set, not their Profile.
_Avoid_: Account, user settings

**Role**:
A named, described grouping of access that a User holds; a Role can be held by many Users. `admin` and `member` are the seeded System Roles. A User's access is the union of the access granted by every Role they hold: Roles combine additively and none outranks another. Renaming a Role does not change which Users hold it.
_Avoid_: Permission group, access level, level

**Role set**:
The complete collection of Roles a User holds; never empty. Roles combine additively, so a User's access is the union of their Role set's grants.
_Avoid_: Role list, assigned roles, permissions

**Role status**:
The lifecycle state of a Role: `active` or `inactive`.
_Avoid_: Role state, enabled/disabled

**System Role**:
A seeded Role the application depends on — `admin` or `member`. A System Role cannot be deleted or deactivated.
_Avoid_: Built-in role, default role

**Administrator**:
A User who holds the admin System Role, whether or not they also hold other Roles.
_Avoid_: Admin user, superuser

**Assignee**:
The User responsible for a Task.
_Avoid_: Owner

**Assign**:
To set a Task's Assignee to a chosen User, or clear it so the Task is unassigned.
_Avoid_: Claim, reassign

**Due date**:
The date and time by which a Task should be completed, stored as a UTC instant and displayed in the user's local timezone. Optional; a Task without one has no due date.
_Avoid_: Deadline

**Task status**:
The lifecycle state of a Task: `todo`, `in-progress`, `done`, or `blocked`.
_Avoid_: Status, state, phase

**Priority**:
The relative urgency of a Task: `low`, `medium`, or `high`.
_Avoid_: Severity, importance

**Bulk action**:
A single user action that applies a change to many records at once.
_Avoid_: Batch update, mass edit

**Bulk-action lifecycle**:
The shared write path for a Bulk action: guard the selection, send one request, report per-row failures, emit the business event, clear the selection, and invalidate the list.
_Avoid_: Batch pipeline, bulk flow

### Page access

**Page**:
A top-level destination in the App shell whose definition and access are stored in the database. A Page is either a System Page or a Custom Page; paths nested under it belong to it, and Profile and the authentication pages are not Pages.
_Avoid_: Screen, view, route, section

**System Page**:
A seeded Page the application depends on — Users, Roles, or Settings. A System Page is always published and cannot be deleted or unpublished.
_Avoid_: Built-in page, core page

**Custom Page**:
A Page that is not a System Page: seeded by the template (Dashboard, Tasks) or created from `/pages`. A Custom Page may be unpublished and deleted.
_Avoid_: User page, dynamic page

**Page definition**:
The database record that owns a Page's slug, titles, description, icon, navigation placement, lifecycle status, Home membership, and access settings. It is the source of truth for whether the Page exists; the Page component supplies its implementation.
_Avoid_: Page record, page row, page config

**Page component**:
The build-time module at `apps/web/src/pages/[slug]/index.tsx` that renders a Custom Page. A Custom Page cannot be published without one.
_Avoid_: Page view, page implementation

**Page manifest**:
The `page.config.ts` module beside a Custom Page's component that declares the API endpoints whose access the Page grants. System Pages declare their endpoint guards in code instead.
_Avoid_: Endpoint config, page routes

**Draft Page**:
A Custom Page that has not been published: absent from navigation and reachable only by its Administrators and Page admins.
_Avoid_: Unpublished Page, inactive Page

**Published Page**:
A Custom Page whose Page definition is `published`: routable and eligible for navigation, subject to Page access.
_Avoid_: Live Page, active Page

**Home Page**:
The Page that `/` resolves to; exactly one Page is the Home Page at a time. If the caller cannot view it, home falls back to the first accessible Published Page in navigation order.
_Avoid_: Landing page, default page, start page

**No-access page**:
The in-shell surface shown when a User opens a Page they may not view; it is not a Page.
_Avoid_: 403 page, error page

**Page access settings**:
The access rules a Page carries: its access mode, its page admins, and its page permissions.
_Avoid_: Page permissions (for this sense), ACL, sharing settings

**Page access mode**:
Whether a Page is `public` — any User may view and edit it — or `private` — only its Administrators, page admins, and permission holders may access it.
_Avoid_: Page visibility, visibility, sharing, access level

**Page admin**:
A User or Role that administers a Page's definition and access settings and has full view and edit access to it; a Page has one or more Page admins. A Page admin need not be an Administrator.
_Avoid_: Page owner, owner, page administrator

**Page permission**:
A View permission or Edit permission on a private Page given to a User or Role. Administrators and Page admins have access without one.
_Avoid_: Page grant, grant, share, ACL entry

**View permission**:
A Page permission that lets a User open a Page and use its read actions.
_Avoid_: View right, view grant, read access

**Edit permission**:
A Page permission that lets a User use a Page's write actions; every Edit permission includes the View permission.
_Avoid_: Edit right, edit grant, write access

### Authentication

**Google sign-in**:
A Federated login where Google is the Identity provider vouching for the User's identity. It authenticates a User but grants no access by itself.
_Avoid_: SSO, social login, Google OAuth

**Federated login**:
Authentication where an external Identity provider vouches for a User's identity, instead of a password held by the application.
_Avoid_: SSO, social auth

**Identity provider**:
An external service that authenticates a person and asserts their identity to the application; Google is the only one this template supports.
_Avoid_: IdP, auth provider

**ID token**:
A short-lived, Google-signed credential asserting who is signing in. It is exchanged for an Access token and never authorises API calls itself.
_Avoid_: Google token, JWT, access token

**Google subject**:
Google's stable identifier for a Google account. A Google sign-in is matched to a User on this value, never on email alone.
_Avoid_: Google id, external id

**Access token**:
The application's own bearer credential that authorises API calls, issued after a password or Google sign-in. It is distinct from an ID token.
_Avoid_: Session token, JWT

**Google-only User**:
A User who signs in through Google sign-in and holds no password. They may set one later through Password reset.
_Avoid_: SSO user, federated user, passwordless account

**Password change**:
An authenticated User setting a new password by supplying the current one.
_Avoid_: Password update, credential rotation

**Password reset**:
Setting a new password without the current one, after proving control of the account's email address.
_Avoid_: Password recovery, reset password

**Reset token**:
A single-use, expiring secret that authorises exactly one Password reset; it is delivered through the account's email address.
_Avoid_: Recovery code, OTP, reset link

### Import and export

**Import**:
Applying a CSV of Task rows to the collection: a row without an id creates a Task, a row with a known id updates that Task.
_Avoid_: Upload, bulk create, sync

**Import preview**:
The classification of a parsed CSV before any write: which rows would create, which would update, and which are invalid and why.
_Avoid_: Validation step, dry run

**Row failure**:
A CSV row the Import could not apply, identified by its position in the file and a reason; the other rows still apply.
_Avoid_: Error row, batch failure

**Export**:
Writing the current Task view — its filters and sort — to a CSV that includes each Task's id so the file can be edited and Imported back.
_Avoid_: Download, backup, dump

**Locale**:
A language and region pair (e.g. `en`, `vi`) used to translate the interface and format currency.
_Avoid_: Language, region

### Realtime

**Live event**:
A notification that a Task changed, pushed from the server to subscribed clients. It is not a Business event.
_Avoid_: Update event, notification, change event

**Live subscription**:
A client's registration for Live events on a channel; the Dashboard holds one while it is open.
_Avoid_: Listener, socket connection

**Task summary**:
The aggregate the Dashboard renders: totals for Tasks and counts by Task status, Priority, and Assignee.
_Avoid_: Stats, metrics, KPI

### Observability

**Analytics session**:
An anonymous, per-tab identity that groups observability entries from one browsing session. It is not the authenticated session and is never linked to a User.
_Avoid_: Session, user session, tracking id

**Business event**:
A record that a user completed a domain action, emitted for product analysis rather than for a durable audit trail.
_Avoid_: Analytics event, telemetry event, audit entry

**Audit log**:
A durable record of who changed what in the application, kept for accountability.
_Avoid_: Activity log, history
