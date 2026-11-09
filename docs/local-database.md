# Local PostgreSQL setup

The local PostgreSQL service on this machine listens on port `5433`.

1. Copy `.env.example` to `.env.local` and set `PG_ADMIN_URL` to a PostgreSQL administrator connection. Keep its password out of source control.
2. Run `npm run db:provision`. This creates database `dinex` and a least-privileged `dinex_app` login with a generated password. It writes only the app `DATABASE_URL` back to ignored `.env.local` and removes `PG_ADMIN_URL`.
3. Run `npm run db:migrate` and `npm run db:seed`.
4. Start the app with `npm run dev`.

Initial staff accounts all use `demopsps@`:

| Username | Role |
|---|---|
| `superadmin` | Super Admin |
| `admin` | Admin |
| `manager` | Manager |
| `billing.staff` | Staff |
| `kitchen.staff` | Staff |

This shared credential is for local bootstrap only. Change passwords after setup.
