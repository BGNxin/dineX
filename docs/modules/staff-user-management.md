# Staff Authentication and User Management

## Purpose and current implementation
DINEX internal staff sign-in and account administration. Online customer accounts, checkout and customer-facing order history remain with the third-party provider. Staff data and password hashes live in PostgreSQL. Supported hospital, order, billing, menu, purchasing and finance screens use PostgreSQL-backed APIs; pages without implemented workflows are identified in the [module status](README.md).

## Screens and journeys
- `/login`: username and password; successful sign-in creates an 8-hour database-backed session.
- `/account/password`: Super Admin, Admin and Manager change their own password, then sign in again.
- `/users`: Super Admin and Admin create users. Super Admin may create every role, including Super Admin. Admin may create Manager and Staff. Managers may reset Staff passwords but cannot create accounts.
- Higher-ranked staff can enable/disable lower-ranked accounts, assign per-user permissions, or reset a password.
- The app checks the current session every 15 seconds; revoked or expired sessions return to sign-in.

## Fields, validation and hierarchy
User fields: lowercase username (3–32 characters, letters/numbers/dot/underscore/hyphen), display name, role, active flag and permission list. Passwords are 8–128 characters and hashed with Node scrypt plus a random salt. Initial local accounts and newly created users use `demopsps@`.

Hierarchy: Super Admin > Admin > Manager > Staff. Only a strictly higher rank can administer an account. Self-password changes are available to Super Admin/Admin/Manager. Higher ranks can reset lower ranks' passwords. Staff cannot change their own password under this policy.

## Session and security behavior
An opaque random token is stored in an HttpOnly, SameSite=Strict cookie; only its SHA-256 digest is stored in PostgreSQL. Sessions expire after eight hours. Every session lookup checks the user's `auth_version`; password changes/resets and account deactivation increment the version and delete sessions. Password hashes never leave the server. The client role switcher has been removed.

## API contract
- `POST /api/auth/login` and `POST /api/auth/logout`
- `GET /api/auth/me`
- `POST /api/auth/change-password` (current + new password; revokes all sessions)
- `GET /api/users`, `POST /api/users`, `PATCH /api/users/:id`, `POST /api/users/:id/password`

Role and permission checks are enforced in route handlers. Per-user grants are saved as a PostgreSQL text array. Future business APIs must enforce the relevant grants before those controls are production authorization.

## Database and mock boundary
`db/schema.sql` creates `dinex_users` and `dinex_sessions`. `npm run db:provision` creates a local `dinex` database and `dinex_app` login from the administrator URL in ignored `.env.local`; `npm run db:migrate` and `npm run db:seed` initialize schema and local staff accounts. Supported business workflows persist to PostgreSQL; local demo records are added only by the explicit guarded database seed script documented in [local database setup](../local-database.md).

## Unresolved items
- Confirm whether Staff should eventually have a self-service password-change flow.
- Confirm whether Admin may create peer Admin accounts (current policy only permits lower-ranked roles).
- Replace the shared local bootstrap password with an invitation or forced-rotation flow before production.
- Define permission keys and enforce them in each business API as backend modules are connected.
