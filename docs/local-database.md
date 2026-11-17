# Local PostgreSQL setup

The local PostgreSQL service on this machine listens on port `5433`.

1. Copy `.env.example` to `.env.local` and set `PG_ADMIN_URL` to a PostgreSQL administrator connection. Keep its password out of source control.
2. Run `npm run db:provision`. This creates database `dinex` and a least-privileged `dinex_app` login with a generated password. It writes only the app `DATABASE_URL` back to ignored `.env.local` and removes `PG_ADMIN_URL`.
3. Run `npm run db:migrate` and `npm run db:seed`. `db/schema.sql` defines auth, individual orders/financial records, hospitals and meal-slot orders, dishes/weekly menus, suppliers/purchases/payables and expenses. The schema migration backfills legacy individual-invoice `amount_paid` values into payment/allocation records without modifying hospital invoice data; legacy columns are retained but no longer read as balances. Permission normalization preserves each account's current explicit grants on reruns. The DDL uses idempotent create/add patterns, but the runner has no migration-version ledger: compare PostgreSQL catalog state and back up the target database before applying changes.
4. Start the app with `npm run dev`.

Before enabling an external provider, set `ORDER_PROVIDER_NAME` to the server-configured provider identity and `ORDER_PROVIDER_TOKEN` to a long random secret shared using a secure channel. The route ignores any provider name in the body, authenticates the configured identity and streams at most 256 KiB. The endpoint accepts a normalized payload; it does not claim compatibility with a provider webhook format, signature scheme or settlement callback. Leave it unconfigured until the provider contract is confirmed.

The safe local test commands are `npm test` for domain checks plus opt-in PostgreSQL integration checks. The Super Admin and business-schema tests run only when `DINEX_SUPERADMIN_TEST_DATABASE_URL` points to the dedicated `dinex_superadmin_test` database. The app role cannot create databases, so set `PG_ADMIN_URL` and `DINEX_SUPERADMIN_TEST_DATABASE_URL` in ignored `.env.local`, enter the administrator password there, then run `npm run db:provision:test`. The provision script creates the named test database if it does not exist and never drops/recreates an existing database. The tests create and remove only uniquely named temporary schemas inside that dedicated database. They refuse to use `dinex` or any URL whose database name is not `dinex_superadmin_test`.

`npm run test:e2e` (alias: `npm run test:e2e:operations`) is the isolated HTTP integration harness. It applies the schema inside a uniquely named temporary schema, starts a separate Next server with `DATABASE_URL` scoped to that schema and `.next-e2e` output, then drops only that temporary schema. It includes user-management concurrency, permission, dish CSV import and deduplication, hospital quantity confirmation and billing, partial receipts/reversals, weekly menu, supplier allocation/reversal and expense checks. Run it only after the dedicated database exists and its URL is configured.

The development database verified on 17 November 2026 is `dinex` on port `5433`, accessed at runtime as `dinex_app`. Its `public` schema has 40 application tables and includes hospital invoice/payment, individual receivable, supplier/payable, cashbook and expense structures. Before removing clearly marked legacy demo rows, a custom-format PostgreSQL backup was created and validated outside the repository. Staff/users, sessions, business profile and a non-demo dish were preserved. A deterministic local demo seed then populated related hospitals, dishes, a published weekly menu, hospital/individual orders, explicitly valued invoices and partial/full payment allocations, suppliers, purchases and expenses. It was run twice to verify idempotency. Counts are machine-specific and are not a guarantee about another developer's database; no production database was touched.

`npm run db:seed:demo` requires `DINEX_ALLOW_DEMO_SEED=true`, rejects production mode and any database other than loopback `dinex` on port 5433, requires an active Super Admin and runs in a transaction. Example records are clearly labelled and fixture tax inputs are explicitly zero; that does not establish a real tax policy. `npm run db:clean:demo -- <backup-path>` is for cleaning clearly marked legacy demo fixtures only after verifying a custom-format backup. It refuses to remove demo financial history and keeps referenced dishes as inactive instead of deleting them. Inspect both scripts and verify the live target and backup before use.

`npm run test:orders:api` remains a legacy destructive smoke test: it inserts and deletes test users, customers, orders, invoices and payments in the database configured on the app server. Do not run it against development or production data. The schema integration test also uses only a temporary schema inside the dedicated DB and does not call HTTP handlers.

Initial staff accounts all use `demopsps@`:

| Username | Role |
|---|---|
| `superadmin` | Super Admin |
| `admin` | Admin |
| `manager` | Manager |
| `billing.staff` | Staff |
| `kitchen.staff` | Staff |

This shared credential is for local bootstrap only. Change passwords after setup.
