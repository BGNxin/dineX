# Local PostgreSQL setup

The local PostgreSQL service on this machine listens on port `5433`.

1. Copy `.env.example` to `.env.local` and set `PG_ADMIN_URL` to a PostgreSQL administrator connection. Keep its password out of source control.
2. Run `npm run db:provision`. This creates database `dinex` and a least-privileged `dinex_app` login with a generated password. It writes only the app `DATABASE_URL` back to ignored `.env.local` and removes `PG_ADMIN_URL`.
3. Run `npm run db:migrate` and `npm run db:seed`. The schema adds individual orders, invoices, payments, allocations, reversals and credit notes alongside the existing auth tables. Migration backfills legacy individual-invoice `amount_paid` values into payment/allocation records without modifying hospital invoice data; legacy columns are retained but no longer read as balances. Re-running the migration is safe.
4. Start the app with `npm run dev`.

Before enabling an external provider, set `ORDER_PROVIDER_NAME` to the server-configured provider identity and `ORDER_PROVIDER_TOKEN` to a long random secret shared using a secure channel. The route ignores any provider name in the body, authenticates the configured identity and streams at most 256 KiB. The endpoint accepts a normalized payload; it does not claim compatibility with a provider webhook format, signature scheme or settlement callback. Leave it unconfigured until the provider contract is confirmed.

The local test commands are `npm test` for domain/permission/provider-input checks and `npm run test:orders:api` for the PostgreSQL-backed API workflow. The API integration test requires a local app and `DINEX_TEST_USERNAME`, `DINEX_TEST_PASSWORD`, `ORDER_PROVIDER_NAME` and `ORDER_PROVIDER_TOKEN` environment variables.

Initial staff accounts all use `demopsps@`:

| Username | Role |
|---|---|
| `superadmin` | Super Admin |
| `admin` | Admin |
| `manager` | Manager |
| `billing.staff` | Staff |
| `kitchen.staff` | Staff |

This shared credential is for local bootstrap only. Change passwords after setup.
