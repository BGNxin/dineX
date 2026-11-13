# DINEX Backend Audit and Implementation Status

**Audit updated:** 13 November 2026
**Branch:** `feat/backend-operations`
**Evidence boundary:** source, schema, docs, isolated PostgreSQL integration tests, isolated HTTP tests and read-only catalog checks of the configured local PostgreSQL database. The development schema migration had already been applied with a verified backup; this audit did not write business records to that database.

## A. Current architecture

DINEX is a Next.js 16 App Router modular monolith. Route Handlers in `app/api/` use the `pg` pool and services in `lib/server/`; PostgreSQL is the intended source of truth. Auth sessions and the individual mess-order/billing module already have schema tables. The existing frontend still uses `lib/store.tsx` and browser `localStorage` for hospital, menu/dish, purchase, supplier, Udhaar, cashbook, and report demo flows.

The configured development database is `dinex`, accessed by runtime role `dinex_app` in `public`. Read-only catalog comparison found 37 public tables, all 37 tables declared by `db/schema.sql`, all 22 declared indexes and all four explicitly added constraints. The application role cannot create databases. There is no schema-version/migration ledger; applied state is verified from PostgreSQL catalogs. The hospital/menu/procurement/expense schema is applied locally.

Authentication uses database-backed opaque sessions, per-user grants, same-origin checks for mutations and server-side permission checks. Super Admin is unrestricted. The Super Admin concurrent-change guard uses one transaction advisory lock and locked/revalidated actor/target rows; isolated PostgreSQL tests verified last-owner protections, competing deactivation, and actor revocation while waiting for the lock.

## B. Module implementation matrix

| Module | Backend state in repository | Actual database state | Frontend integration / limitation |
|---|---|---|---|
| Authentication and sessions | PostgreSQL login/logout/me/password change | Present and used | Connected |
| Users and role permissions | PostgreSQL list/create/update/deactivate/password reset; requests revalidate actor | Present and used | Connected; isolated concurrency tests pass |
| Super Admin protection | Transaction-scoped advisory lock, actor/target `FOR UPDATE`, persisted active-owner count | PostgreSQL-backed; no new table required | Six isolated regression scenarios pass; fix merged with PR #2 |
| Business profile/settings | Profile table only | Present | No settings API; UI state remains demo |
| Hospitals | CRUD with soft deactivation, search and pagination | PostgreSQL schema applied; API tests pass | Hospitals screen still uses localStorage |
| Hospital daily meal orders | One-per-hospital/date/slot draft, correction audit, confirmed line quantities and draft cancellation | PostgreSQL schema applied; API tests pass | Existing screen does not call API; no rates or billing amount |
| Recurring hospital orders | Missing | No tables | Cutoff, calendar and holiday rules not defined |
| Weekly menu scheduling | Dishes, weekday schedules, draft/publish/supersede and public read | PostgreSQL schema applied; the local-only demo seed creates a draft that is not public until published; API tests pass | Staff dish/menu screens and public menu use the APIs |
| Individual mess orders | PostgreSQL CRUD/status/correction/archive, provider intake, invoice issuance, payments/allocations/reversals and reports | Present and used by API | Individual order components call API; legacy demo data remains separate |
| External ordering provider | Authenticated intake boundary and idempotent provider reference | Individual order tables present | Provider name/token not configured in `.env.local`; no provider contract or live connectivity |
| Customer management | Minimal operational mess-customer list/create and duplicate warning | Present | No customer accounts or checkout (correctly external) |
| Kitchen operations | Individual order status transitions only | Individual order tables present | No hospital kitchen assignments, preparation quantities, dispatch or accepted delivery records; centre assignment deferred |
| Hospital billing/invoices | Explicit owner-authorized invoice issuance from confirmed orders; manual billed quantities/rates and explicit tax rate; partial receipts and reversals | PostgreSQL invoice, line, payment, allocation and reversal tables applied; isolated API tests pass | `/billing` hospital panel is integrated. No invoice void/credit-note workflow or rate schedule; tax policy remains a client/accountant decision |
| Individual billing | Explicit order invoice endpoint and credit notes | Present | Separate from legacy hospital bill UI |
| Individual payments/receivables | Payment records, multi-invoice allocations, reversals and derived balances | Present | Legacy payment/Udhaar UI still reads localStorage |
| Supplier management | CRUD, soft deactivation, payable ledger/search | PostgreSQL schema applied; API tests pass | Existing supplier UI is localStorage |
| Purchases and supplier Udhaar | Purchase snapshots, idempotent posting, supplier payment allocations, derived balance and reversals | PostgreSQL schema applied; API tests pass | Not wired to existing UI; no inventory receipt or supplier advances |
| Expenses | Idempotent expense posting and append-only reversal | PostgreSQL schema applied; API tests pass | Cashbook screen still localStorage |
| Inventory and stock | Missing | No stock tables | No movement, receiving, transfer or consumption workflow |
| Reports and exports | Individual-order financial report and permission-checked CSV exports for supported operational/financial entities | PostgreSQL source tables | Legacy reports remain demo state; CSV exports are available but general operational dashboards and advanced filters are not implemented |

## C. API inventory

`SA` means Super Admin can access through the owner bypass. For other users, access requires the listed explicit grant. Mutating routes also check same-origin.

| Route | Methods and purpose | Authentication / permission | PostgreSQL backing |
|---|---|---|---|
| `/api/auth/login` | POST: sign in | Public entry; credentials validated | `dinex_users`, `dinex_sessions` |
| `/api/auth/logout` | POST: sign out | Session | `dinex_sessions` |
| `/api/auth/me` | GET: authenticated profile | Session | Users/profile |
| `/api/auth/change-password` | POST: change own password | `account.password_change` | Users/sessions |
| `/api/users` | GET/POST: list/create staff | `users.view`, `users.create` plus `roles.manage` as required | Users |
| `/api/users/:id` | PATCH/DELETE: edit/deactivate | `users.update`, `users.delete`, role hierarchy | Users/sessions |
| `/api/users/:id/password` | POST: reset a lower-role user's password | `users.update` and hierarchy | Users/sessions |
| `/api/customers` | GET/POST: operational mess customer lookup/create | `customers.view`, `customers.create` | `dinex_mess_customers` |
| `/api/orders` | GET/POST: list/create individual orders | `orders.view`/`kitchen.view`, `orders.create` | Individual order tables |
| `/api/orders/:id` | PATCH/DELETE/POST: correct, archive and restore | `orders.update` / `orders.delete` | Individual order/history/invoice tables |
| `/api/orders/:id/status` | PATCH: lifecycle transition/cancel | `kitchen.update`, `orders.update` or `orders.cancel` according to requested transition | Order/status history |
| `/api/orders/:id/invoice` | POST: explicit individual invoice issuance | `billing.create` | Individual invoice table |
| `/api/integrations/orders` | POST: authenticated provider intake | Configured bearer credential; provider identity server-bound | Individual orders/history |
| `/api/payments` | GET/POST: individual invoices/payments | `payments.view`/`billing.view`, `payments.record` | Individual invoice/payment/allocation tables |
| `/api/payments/:id/reversal` | POST: reverse receipt | `payments.reverse` | Payment reversal table |
| `/api/invoices/:id/credit-notes` | POST: issue credit note | `billing.credit_note` | Credit-note table |
| `/api/reports/individual-orders` | GET: individual order/invoice/payment summary | `reports.view` | Individual order/financial tables |
| `/api/hospitals` | GET/POST: paginated search/create | `hospitals.view`, `hospitals.create` | `dinex_hospitals` (schema applied) |
| `/api/hospitals/:id` | GET/PATCH/DELETE: update/deactivate | `hospitals.update`, `hospitals.delete` | New hospital table |
| `/api/hospital-orders` | GET/POST: list/create per-slot service order | hospital/catering view, `catering.create` | New service order/line/event tables |
| `/api/hospital-orders/:id` | GET/PATCH: read/correct draft | hospital/catering view, `catering.update` | New service order/line/event tables |
| `/api/hospital-orders/:id/confirm` | POST: record confirmed count for every line | `catering.update` | New service order/line/event tables |
| `/api/hospital-orders/:id/cancel` | POST: cancel a draft with reason | `catering.cancel` | New service order/event tables |
| `/api/hospital-invoices` | GET/POST: list invoices and explicitly issue from confirmed orders using supplied billed quantity, rate and tax | `billing.view`, `billing.create` | Hospital invoice and invoice-line tables |
| `/api/hospital-payments` | POST: record fully allocated receipt across invoices for one hospital | `payments.record` | Hospital payment/allocation tables |
| `/api/hospital-payments/:id/reversal` | POST: append reasoned receipt reversal | `payments.reverse` | Hospital payment-reversal table |
| `/api/dishes` | GET/POST: dish search/create | `menu.view`, `menu.edit` | `dinex_dishes` (schema applied) |
| `/api/dishes/:id` | PATCH/DELETE: update/deactivate dish | `menu.edit` | New dish table |
| `/api/menu/weekly` | GET/POST: browse/create weekly draft | `menu.view`, `menu.edit` | New weekly menu/item/event tables |
| `/api/menu/weekly/:id` | PATCH: replace a draft schedule with reason | `menu.edit` | New weekly menu tables |
| `/api/menu/weekly/:id/publish` | POST: publish and supersede prior week version | `menu.publish` | New weekly menu/event tables |
| `/api/menu/public` | GET: public date-based available menu | Public read | New published weekly menu tables |
| `/api/suppliers` | GET/POST: supplier search/create | `suppliers.view`, `suppliers.create` | New supplier table |
| `/api/suppliers/:id` | GET/PATCH/DELETE: payable ledger/edit/deactivate | `purchases.view`, `suppliers.update`, `suppliers.delete` | New supplier/purchase/payment tables |
| `/api/purchases` | GET/POST: browse and post actual purchases | `purchases.view`, `purchases.create` | New purchase/line/event tables |
| `/api/purchases/:id/reversal` | POST: reverse purchase after payment reversals | `purchases.update` | New purchase reversal table |
| `/api/supplier-payments` | GET/POST: record fully allocated supplier payments | `purchases.view`, `payments.record` | New supplier payment/allocation tables |
| `/api/supplier-payments/:id/reversal` | POST: reverse supplier payment | `payments.reverse` | New supplier payment reversal table |
| `/api/expenses` | GET/POST: filter and record expenses | `cashbook.view`, `cashbook.create` | New expense/event tables |
| `/api/expenses/:id/reversal` | POST: reverse expense | `cashbook.update` | New expense reversal table |
| `/api/export/:module` | GET: permission-checked CSV export for supported operational and financial entities | Module-specific view permission | Corresponding PostgreSQL tables |

## D. Missing endpoints and incomplete workflows

- No hospital service-agreement/rate API, recurring-order generation, kitchen assignment, preparation, dispatch, delivery acceptance, discrepancy approvals, invoice void/credit-note correction or hospital-specific reports.
- No receipt/stock API, inventory ledger, unit conversion, stock transfers/adjustments, consumption or purchase receiving. Purchases currently mean an actual purchase already incurred; they are not purchase orders or goods receipts.
- No business settings/profile mutation endpoint, audit/event browsing endpoint, general operational reports, health endpoint, role catalogue endpoint, or generic CRUD for legacy demo modules.
- Broader hospitals, supplier, purchases, Udhaar and cashbook screens remain localStorage demos and do not call the APIs. Billing, dishes, weekly-menu editing and public-menu reads use the new database-backed endpoints.
- The new APIs use bounded request-body reads, bounded list pagination, server authorization, transactional multi-row writes and soft deletion/reversal where applicable. The isolated HTTP harness in `tests/business-operations.api.test.mjs` passes against a temporary schema in the dedicated test database.

## E. Schema and integrity gaps

The new tables in `db/schema.sql` are present in the configured local database. New hospital operations are centre-neutral and retain requested/confirmed quantities separately. Hospital invoices snapshot only staff-entered billed quantities and rates and require an explicit tax rate; payment records and allocations remain separate. Supplier payments require exact explicit allocations and do not support advances. Individual customer payment advances are supported with explicit later allocation batches. Expenses and supplier financial corrections append reversals; original records remain.

The current schema does not implement a general business/tenant key, service agreements, versioned hospital rates, hospital invoices, kitchen fulfilment records, inventory movements, goods receipts, supplier terms/due dates, finance journal, or client-side cutover/import. Supplier payment over-allocation is serialized in the API by locking purchase rows; no standalone SQL constraint or trigger protects arbitrary manual SQL writes. Direct database writes outside the API must therefore remain restricted to trusted migration/admin operations. The schema migration does not recreate role defaults on repeat runs; it maps each account's persisted grants and updates only when the normalized grant array differs. The migration runner still has no version ledger.

## F. Verification and coverage

- Read-only database checks returned `current_database=dinex`, `current_user=dinex_app`, schema `public`, 37 public tables, and no missing declared table, index or named constraint. The migration runner does not record a version number.
- `npm test`: 28 passed, 0 failed, 0 skipped. This includes a schema-rerun test for explicit permissions, isolated schema tests and six Super Admin concurrency/access regression scenarios; the tests refuse to run outside `dinex_superadmin_test`.
- `npm run test:e2e`: passed against an ephemeral schema in the dedicated test database. It covered user permissions/session behavior, individual order lifecycle/provider idempotency, explicit invoices/payments/reversals, hospitals/menu/quantity confirmation, manually entered hospital billing, supplier purchases/payables/over-allocation/reversals, expenses and streamed request-size limits.
- `npm run typecheck`: passed.
- `npm run build` with the isolated `.next-build-verification` output directory: passed. Next.js added temporary output-directory entries to `tsconfig.json` and changed `next-env.d.ts`; those generated edits were restored after verification.
- `git diff --check`: passed before release staging.
- Verification distinguishes source inspection from isolated PostgreSQL tests and isolated HTTP Route Handler tests. Existing UI pages are not end-to-end integrated with the new hospital/menu/procurement/expense APIs.

## G. Prioritized implementation roadmap

1. **P0 — Deployment access and migration governance:** remove bootstrap passwords from real accounts, require credential rotation, add versioned migration tracking and run migration preflight/backup procedures for each deployment. Keep direct database writes restricted to trusted operators.
2. **P1 — UI-to-API integration:** connect the broader hospital, supplier, purchase, Udhaar and cashbook screens to persisted APIs; remove localStorage as the apparent source of truth only as each API-backed screen is verified.
3. **P2 — Hospital completion:** agree rates, tax treatment, recurring cutoffs, cancellation/refusal charges, delivery acceptance and approval rules; then implement agreements, fulfilment and invoice correction workflows without changing the implemented manual hospital billing rules.
4. **P3 — Procurement/inventory:** decide whether purchase posting means ordered or received, supplier terms/advances and stock ownership; add receiving and a stock movement journal with reconciliation and reports.
5. **P4 — Prototype readiness:** wire every listed screen to PostgreSQL, add role-specific HTTP tests, exports and operations dashboards; verify migrations, backup/restore and no localStorage-authoritative writes remain for business records.
