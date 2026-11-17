# DINEX Backend Audit and Implementation Status

**Audit snapshot:** 17 November 2026, before the follow-up database-backed screen integrations and local fixture refresh on the same branch.
**Branch at snapshot:** `feat/hospital-operations`
**Notice:** This document preserves the earlier module-by-module audit and is not the current frontend integration status. Its statements that the dashboard, reports, payments or expenses are demo-only are superseded by the current [README](../README.md), [module status](modules/README.md), and [architecture](architecture.md). The database cleanup and demo fixture details are in [local database setup](local-database.md).

## A. Current architecture

At the time of this audit snapshot, DINEX was a Next.js 16 App Router modular monolith. The details below are retained as historical findings; check current docs and source before relying on workflow status.

The configured development database is `dinex`, accessed by runtime role `dinex_app` in `public`. A previous read-only catalog comparison found 37 public tables before the Cashbook addition; this turn verified the three new Cashbook tables and a total of 40 tables. The application role cannot create databases. There is no schema-version/migration ledger; applied state is verified from PostgreSQL catalogs. Hospital/menu/procurement/expense structures and the targeted Cashbook tables are applied locally.

Authentication uses database-backed opaque sessions, per-user grants, same-origin checks for mutations and server-side permission checks. Super Admin is unrestricted. The Super Admin concurrent-change guard uses one transaction advisory lock and locked/revalidated actor/target rows; isolated PostgreSQL tests verified last-owner protections, competing deactivation, and actor revocation while waiting for the lock.

## B. Module implementation matrix

| Module | Backend state in repository | Actual database state | Frontend integration / limitation |
|---|---|---|---|
| Authentication and sessions | PostgreSQL login/logout/me/password change | Present and used | Connected |
| Users and role permissions | PostgreSQL list/create/update/deactivate/password reset; requests revalidate actor | Present and used | Connected; isolated concurrency tests pass |
| Super Admin protection | Transaction-scoped advisory lock, actor/target `FOR UPDATE`, persisted active-owner count | PostgreSQL-backed; no new table required | Six isolated regression scenarios pass; fix merged with PR #2 |
| Business profile/settings | Profile table only | Present | No settings API; UI state remains demo |
| Hospitals | CRUD, active/inactive status, search and pagination | PostgreSQL schema applied; API tests cover status changes | `/hospitals` screen is integrated with the APIs; no hard delete |
| Hospital daily meal orders | One-per-hospital/date/slot, requested/confirmed/fulfilled quantities, audited corrections, confirmation, fulfillment, status history and pre-fulfillment cancellation | Existing tables plus additive fulfilled quantity/status extension; applied to this machine's local `dinex` DB in a targeted transaction | `/hospitals` screen is integrated. Kitchen preparation/dispatch/delivery and rates remain out of scope |
| Canteen daily overview | Published menu and paginated hospital order summary for the local date | Reads the public menu and hospital-order tables | `/canteen` now reads those PostgreSQL APIs and links to the existing edit/order workflows; no patient-diet or production-board behavior |
| Recurring hospital orders | Missing | No tables | Cutoff, calendar and holiday rules not defined |
| Weekly menu scheduling | Dishes, weekday schedules, draft/publish/supersede and public read | PostgreSQL schema applied; the local-only demo seed creates a draft that is not public until published; API tests pass | Staff dish/menu screens and public menu use the APIs |
| Individual mess orders | PostgreSQL CRUD/status/correction/archive, provider intake, invoice issuance, payments/allocations/reversals and reports | Present and used by API | Individual order components call API; legacy demo data remains separate |
| External ordering provider | Authenticated intake boundary and idempotent provider reference | Individual order tables present | Provider name/token not configured in `.env.local`; no provider contract or live connectivity |
| Customer management | Minimal operational mess-customer list/create and duplicate warning | Present | No customer accounts or checkout (correctly external) |
| Kitchen operations | Individual order status transitions only | Individual order tables present | No hospital kitchen assignments, preparation quantities, dispatch or accepted delivery records; centre assignment deferred |
| Hospital billing/invoices | Explicit owner-authorized invoice issuance from confirmed or fulfilled orders; manual billed quantities/rates and explicit tax rate; partial receipts and reversals | PostgreSQL invoice, line, payment, allocation and reversal tables applied; isolated API tests cover fulfilled-order eligibility | `/billing` hospital panel remains integrated. No invoice void/credit-note workflow or rate schedule; tax policy remains a client/accountant decision |
| Individual billing | Explicit order invoice endpoint and credit notes | Present | Separate from legacy hospital bill UI |
| Individual payments/receivables | Payment records, multi-invoice allocations, reversals and derived balances | Present | `/udhaar` is integrated; `/payments` remains a separate demo screen |
| Supplier management | CRUD, soft deactivation, payable ledger/search | PostgreSQL schema applied; API tests pass | Integrated under `/purchases` |
| Purchases and supplier Udhaar | Purchase snapshots, idempotent posting, supplier payment allocations, derived balance and reversals | PostgreSQL schema applied; API tests pass | `/purchases` is integrated; no inventory receipt or supplier advances |
| Cashbook | Combined source ledger, manual inflows, reversals and export | Three additive tables applied; isolated API tests pass | `/cashbook` uses PostgreSQL; it is not a reconciled accounting system |
| Expenses | Idempotent expense posting and append-only reversal | PostgreSQL schema applied; API tests pass | API-only; no dedicated connected Expenses screen |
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
| `/api/hospital-orders` | GET/POST: list/create per-slot service order; filters include date, hospital, state and billing eligibility | hospital/catering view, `catering.create` | Service order/line/event tables |
| `/api/hospital-orders/:id` | GET: read order and audit history; PATCH: edit draft with reason | hospital/catering view, `catering.update` | Service order/line/event tables |
| `/api/hospital-orders/:id/confirm` | POST: record confirmed count for every line | `catering.update` | Service order/line/event tables |
| `/api/hospital-orders/:id/quantities` | PATCH: audit correction to requested and confirmed values before fulfillment/invoicing | `catering.update` | Service order/line/event tables |
| `/api/hospital-orders/:id/fulfill` | POST: record fulfilled count for every line and mark order fulfilled | `catering.update` | Fulfilled quantity/status extension plus order events |
| `/api/hospital-orders/:id/cancel` | POST: cancel a draft or confirmed order before fulfillment/invoicing | `catering.cancel` | Service order/event tables |
| `/api/hospital-invoices` | GET/POST: list invoices and explicitly issue from confirmed or fulfilled orders using supplied billed quantity, rate and tax | `billing.view`, `billing.create` | Hospital invoice and invoice-line tables |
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
| `/api/cashbook` | GET/POST: combined ledger and manual inflows | `cashbook.view`, `cashbook.create` | Cashbook tables plus expense/payment sources |
| `/api/cashbook/:id/reversal` | POST: reverse a manual inflow | `cashbook.update` | Cashbook reversal/event tables |
| `/api/export/:module` | GET: permission-checked CSV export for supported operational and financial entities | Module-specific view permission | Corresponding PostgreSQL tables |

## D. Missing endpoints and incomplete workflows

- No hospital service-agreement/rate API, recurring-order generation, kitchen assignment, preparation, dispatch, delivery acceptance, discrepancy approvals, invoice void/credit-note correction or hospital-specific reports.
- No receipt/stock API, inventory ledger, unit conversion, stock transfers/adjustments, consumption or purchase receiving. Purchases currently mean an actual purchase already incurred; they are not purchase orders or goods receipts.
- No business settings/profile mutation endpoint, audit/event browsing endpoint, general operational reports, health endpoint, role catalogue endpoint, or generic CRUD for legacy demo modules.
- `/purchases`, `/udhaar`, `/cashbook`, `/hospitals`, hospital billing, dishes, weekly-menu editing and public-menu reads are connected to their PostgreSQL APIs. The Expenses screen, `/payments`, dashboard and general reports remain incomplete or demo-backed. The fulfillment extension was applied to this machine's confirmed local `dinex` development database in a targeted transaction; the full schema runner was skipped because it contains unrelated role-permission normalization and legacy-payment backfill steps. No business rows or production database were modified.
- The new APIs use bounded request-body reads, bounded list pagination, server authorization, transactional multi-row writes and soft deletion/reversal where applicable. The isolated HTTP harness in `tests/business-operations.api.test.mjs` passes against a temporary schema in the dedicated test database, including Cashbook posting/search/idempotency/reversal/export.

## E. Schema and integrity gaps

The hospital and other operations tables in `db/schema.sql` are present in the configured local database. The `fulfilled_quantity`, fulfillment metadata and status/event constraints were applied to this machine's confirmed local `dinex` database in a targeted transaction. Hospital operations retain requested, confirmed and fulfilled quantities separately. Hospital invoices snapshot only staff-entered billed quantities and rates and require an explicit tax rate; payment records and allocations remain separate. Supplier payments require exact explicit allocations and do not support advances. Individual customer payment advances are supported with explicit later allocation batches. Expenses and supplier financial corrections append reversals; original records remain.

The current schema does not implement a general business/tenant key, service agreements, versioned hospital rates, kitchen fulfilment/dispatch/delivery records, inventory movements, goods receipts, supplier terms/due dates, a finance journal, or client-side cutover/import. Hospital invoices exist with explicit manual quantity/rate/tax inputs, but hospital invoice correction is missing. Supplier payment over-allocation is serialized in the API by locking purchase rows; no standalone SQL constraint or trigger protects arbitrary manual SQL writes. Direct database writes outside the API must therefore remain restricted to trusted migration/admin operations. The schema migration does not recreate role defaults on repeat runs; it maps each account's persisted grants and updates only when the normalized grant array differs. The migration runner still has no version ledger.

## F. Verification and coverage

- Read-only database checks returned `current_database=dinex`, `current_user=dinex_app`, schema `public`; the three Cashbook tables and three Cashbook indexes were verified after the targeted transaction. The prior full catalog comparison was before those tables were added. The migration runner does not record a version number.
- `npm test`: 28 passed, 0 failed, 0 skipped. This includes a schema-rerun test for explicit permissions, isolated schema tests and six Super Admin concurrency/access regression scenarios; the tests refuse to run outside `dinex_superadmin_test`.
- `npm run test:e2e`: passed against an ephemeral schema in the dedicated test database. It covered user permissions/session behavior, individual order lifecycle/provider idempotency, explicit invoices/payments/reversals, hospitals/menu/quantity confirmation, manually entered hospital billing, supplier purchases/payables/over-allocation/reversals, Cashbook posting/search/idempotency/reversal/export, expenses and streamed request-size limits.
- `npm run typecheck`: passed.
- `npm run build` with the isolated `.next-cashbook-verification` output directory: passed. Temporary route/type output paths were removed/restored after verification; existing worktree changes were preserved.
- `git diff --check`: passed before release staging.
- Verification distinguishes source inspection from isolated PostgreSQL tests and isolated HTTP Route Handler tests. Cashbook API workflows are covered by isolated HTTP tests; the authenticated Cashbook interaction has not been visually verified in the browser this turn. Expenses still lacks a connected screen.

## G. Prioritized implementation roadmap

1. **P0 — Deployment access and migration governance:** remove bootstrap passwords from real accounts, require credential rotation, add versioned migration tracking and run migration preflight/backup procedures for each deployment. Keep direct database writes restricted to trusted operators.
2. **P1 — UI-to-API integration:** connect remaining demo-backed modules, especially Expenses, general reports, dashboard and `/payments`, to supported PostgreSQL APIs; never present browser-local state as authoritative.
3. **P2 — Hospital completion:** agree rates, tax treatment, recurring cutoffs, cancellation/refusal charges, delivery acceptance and approval rules; then implement agreements, fulfilment and invoice correction workflows without changing the implemented manual hospital billing rules.
4. **P3 — Procurement/inventory:** decide whether purchase posting means ordered or received, supplier terms/advances and stock ownership; add receiving and a stock movement journal with reconciliation and reports.
5. **P4 — Prototype readiness:** connect supported screens to PostgreSQL and keep other pages explicitly non-operational, add role-specific HTTP tests, exports and operations dashboards; verify migrations, backup/restore and no localStorage-authoritative writes remain for business records.
