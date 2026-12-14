# Roles: an owner, admins he chooses, everyone else — design

Date: 2026-12-14 · Approved approach: 1 (roles in the database, owner from settings)

## Why

Admin today = an email in `ADMIN_EMAILS`: secure (checked on the server, every request,
404 for anyone else) but changing it needs a redeploy, nothing records who got access,
and every admin can do everything. Mann wants industry-standard access control: only he
decides who is an admin, nobody gets in by a link, mistakes are hard to make.

## Principles (OWASP Authorization Cheat Sheet, Developer Guide §access control)

Deny by default · least privilege · checked on the server on every request (roles read
from the database, never from the token or the browser) · every grant, removal and refused
attempt logged.

## Roles and permissions

| Role | Who | How |
|---|---|---|
| **owner** | Mann | His email in `OWNER_EMAILS` (Render). Never stored, never removable from the app → no lockout. Must be a verified account. |
| **admin** | people the owner adds | A row in `user_roles`, added/removed by the owner in the app. |
| user | everyone else | No row. |

Permissions live in code (`domain/permissions.js`):

- `errors:read`, `errors:manage` → owner, admin
- `admins:manage` → owner only

Anything not listed is denied.

## Data (new tables only — existing tables untouched, so deploying before the migration can't break sign-in)

- `user_roles`: id, userId (FK, cascade), role ('admin'), grantedById, createdAt; unique (userId, role).
- `admin_audit`: id, at, actorId?, actorEmail?, action ('grant' | 'revoke' | 'denied'),
  targetUserId?, targetEmail?, role?, detail? (e.g. the refused path), ip?.
  Kept 180 days (pruned by the 6-hourly job).

## Server

- `requirePermission(permission)` after `requireAuth`: owner by `OWNER_EMAILS` (verified
  email only); admin by `user_roles`. Denied → **404** (the page doesn't exist for them) and
  a `denied` audit row (at most one per user/path a minute). A missing `user_roles` table
  (before the migration) counts as no admins — the owner still works.
- `/api/admin/errors/*` → `errors:read` / `errors:manage` (replaces `ADMIN_EMAILS`).
- `/api/admin/people` (`admins:manage`):
  - `GET` → owners (from settings), admins (who added them, when), the last 100 audit rows.
  - `POST { email, password? }` → make an existing, **verified** account an admin.
    **Step-up**: the owner re-enters their password; an owner without a password (Google/Apple
    sign-in) must have signed in within the last 10 minutes. Not an existing verified account
    → 404 "No verified ShiftBuddy account uses this email". Already admin / is an owner → 409.
  - `DELETE /:userId` → remove admin (owners can't be removed here).
- Admin routes rate-limited (60/min).
- `/auth/me`: `roles` and `permissions` arrays; `isAdmin` kept (= can `errors:read`).
- `ADMIN_EMAILS` still read as the old name for `OWNER_EMAILS` when that isn't set (no lockout
  during the switch); documented as deprecated.

## Web

- An **Admin** entry in the sidebar/menu only for people with any admin permission.
- `/admin` hub: Errors; People (owner only).
- `/admin/people` (owner only): owners, admins with Remove, "Add an admin" (email +
  password, or "sign in again" for password-less owners), and the history.
- Everyone else: the 404 page, as today.

## Calls made

Owner from settings (not the database) so nobody — including a bug — can remove him;
admins must already have a verified account (no invites to unknown addresses); 404 not 403
for the refused; step-up only for granting (removing is the safe direction).
