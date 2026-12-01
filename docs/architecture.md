# DINEX Architecture Blueprint

**Status:** Current implementation and target architecture
**Last verified:** 1 December 2026
**Scope:** Hospital meal operations, individual mess orders, kitchen fulfillment, billing, collections, procurement, expenses and basic inventory. Third-party software owns online customer accounts and checkout.

## 1. Architecture verdict and guiding model

### Implemented application architecture

The active system is a Next.js App Router application and modular monolith: `app/` and `components/` render the UI, Route Handlers in `app/api/` enforce request validation and permissions, and `lib/server/` owns PostgreSQL access and domain operations through `pg`. `lib/store.tsx` contains authenticated-session state only; operational data is not persisted in browser `localStorage`. Supported screens explicitly call their PostgreSQL APIs. Screens without an implemented backend workflow are disabled or identified as incomplete rather than populated with fabricated business records.

Implemented end-to-end UI/API paths include staff authentication and user management; hospital CRUD, meal-slot orders and manual hospital billing; hospital centre assignments and kitchen quantity stages; individual orders, a centre-neutral kitchen queue, invoices, payments and Udhaar; dishes, weekly menus and public menu; supplier/purchase operations; cashbook accounts and source-linked movements; expense posting; and database-backed dashboard and report summaries. Settings persist business identity/contact and GST registration, default quote validity, default payment terms and MSME classification. Event catering now supports booking and venue details, expiring quote revisions with agreed cancellation terms/fees, explicit GST classification and manually confirmed amounts, owner-controlled service and cancellation invoices with due dates, separately posted collections/allocations/refunds/reversals/credit notes, and centre assignment with actor-attributed kitchen history. DINEX validates supplied tax math and place-of-supply component consistency but does not decide tax classification or rates; a qualified adviser must confirm applicable GST treatment. GST invoice timing and registered micro/small payment-term limits are guarded with editable business terms; they do not replace legal/accountant review. Catering reports remain all-time totals rather than historical reconciliation. Inventory is deferred. Cashbook inflows/outflows include persisted expense, catering receipt, refund and reversal sources. The cashbook is not a double-entry or reconciled accounting system; daily close is a calculated view and historical postings without account attribution remain unassigned. Catering additive migrations were applied to the verified local development database after a custom-format backup. Demo fixture scripts are local-only guarded and do not alter production data. See [module status](modules/README.md) for screen-level boundaries and [local database](local-database.md) for setup and seed safeguards.

Retain the modular monolith, PostgreSQL, responsive web app, REST/OpenAPI, immutable financial source records and location-aware design. DINEX owns hospital operations and staff-entered individual mess orders. The external ordering provider owns online customer accounts and checkout. Provider-originated orders enter DINEX through a normalized provider boundary and then use the same internal order lifecycle as staff-entered mess orders:

1. **Hospital meal operations:** hospital → daily service orders by five meal slots → requested/confirmed/fulfilled quantities → centre assignments and kitchen events → manually confirmed hospital invoice → separate payment and allocation.
2. **Event catering:** enquiry/booking → versioned expiring quote and accepted cancellation terms → client decision → centre planning and kitchen fulfillment → manually confirmed service invoice, or an audited cancellation charge invoice when contract terms allow → separate collections, allocations, refunds or reversals.
3. **Individual mess orders:** staff entry or provider intake → canonical individual order record carrying customer, service date and meal slot → kitchen fulfillment → order-linked billing → reports. Source (`staff` or `provider`) and external provider order reference are retained on the order.
4. **Third-party ownership:** customer account, cart, payment checkout and customer-facing order history remain external. DINEX may retain the minimum operational customer display/contact fields and provider customer reference required to select, fulfill and bill an individual mess order; this is not a customer login, cart or general CRM.

The core concepts are **service** (requested, prepared, dispatched and accepted), **money** (charged, collected, owed or paid) and **resources** (received, transferred, adjusted, consumed or wasted). Orders describe intended service; Kitchen Operations records what happened. Billing snapshots the approved service/rate/tax facts; payments and party ledgers record settlement independently.

Petpooja’s public product pages describe connected billing, inventory, CRM, menu, central-kitchen, online-order and reporting functions. BGNx describes RetailB as connecting billing, inventory, purchasing, customers, suppliers, financial records and reporting. DINEX uses the connected-operations pattern, adapted to meal-slot catering, delivery acceptance, hospital agreements and supplier credit. These are public product references, not affiliation or compatibility claims: [Petpooja POS](https://www.petpooja.com/poss), [Petpooja product features](https://www.petpooja.com/us/poss), [RetailB by BGNx](https://bgnx.in/product/retailb/).

### Current MVP versus production target

The active Next.js frontend and PostgreSQL APIs support the integrated flows listed above within their module limits. Hospital and catering billing require staff to enter billed quantities, rates and tax amounts explicitly. A persisted weekly schedule may mark a special dish, which the public menu displays. Udhaar derives invoice balances from payment allocations, credit notes and reversals. Purchases derive supplier balances from posted purchases and allocated payments. Cashbook account balances derive from opening balances plus movements in payment, expense and catering source tables, manual inflows and paired transfers; refunds and reversals remain visible as source events. The cashbook is not double-entry accounting; daily close is a calculated view and historical postings without account attribution remain unassigned. `db/schema.sql` remains the fresh-schema source, while focused additive changes are kept under `db/migrations/`; there is no global migration-version ledger. The earlier [`index.html`](../index.html) and [`app.js`](../app.js) remain legacy reference files. Inventory, provider-specific live integration, automated GST classification/rate determination, centre-level catering stage capture and comprehensive historical reconciliation remain incomplete. Follow the [root README](../README.md), [module status](modules/README.md), [local database guide](local-database.md) and [development workflow](development-workflow.md).

### Implemented technical baseline for future development

The currently implemented web stack is Next.js 16 App Router, React 19 and TypeScript. Routes live in root `app/`; development and production builds explicitly select Webpack. Browser UI calls Next.js Route Handlers under `app/api/`; server-only code in `lib/server/` owns the PostgreSQL pool, password hashing, session resolution and authorization. UI components must not connect directly to PostgreSQL.

The local auth schema is in [`db/schema.sql`](../db/schema.sql):

- `dinex_users` stores a normalized unique login username, display name, role, active flag, per-user permission keys, salted scrypt password hash, creator and `auth_version`.
- `dinex_sessions` stores only a SHA-256 digest of a random opaque session token, the user/version it belongs to, its expiry and timestamps. The browser receives the raw token only in an HttpOnly, SameSite=Strict cookie; production cookies are Secure. Sessions last eight hours.
- A password change/reset or deactivation increments `auth_version` and removes that user's sessions. The client rechecks its session every 15 seconds. `/api/auth/me` distinguishes a missing cookie from an invalid/expired/revoked cookie; a missing cookie does not claim that the user's account or password changed. Temporary API/database errors do not clear an already authenticated client session, and overlapping session checks cannot overwrite a newer result.

Authentication endpoints are `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` and `POST /api/auth/change-password`. Staff administration endpoints are `GET/POST /api/users`, `PATCH /api/users/:id` and `POST /api/users/:id/password`. Route handlers enforce the hierarchy Super Admin > Admin > Manager > Staff. Only Super Admin can create a Super Admin; Super Admin account changes are serialized and the acting account is revalidated inside the transaction. Account permissions are stored per user. Protected module endpoints enforce explicit grants server-side. The connected screens are listed in the README and module index; Super Admin bypasses per-user grants while other users require explicit grants.

Individual orders use `dinex_mess_customers`, `dinex_individual_orders`, `dinex_individual_order_lines` and append-only order events. Operational customer rows are not login identities. Orders and invoices are separate records; order lifecycle changes never create invoices. Invoice creation is an explicit owner-authorized action after server validation; issued invoices record amounts owed. Payments are posted records and allocations link one payment to one or more invoices. An invoice may have allocations from multiple payments. Outstanding is calculated from posted allocations less credit notes, never from an amount-paid field on the invoice. Allocation, reversal and credit-note writes use transactions, idempotency keys, foreign keys and row locks to prevent duplicate posting and over-allocation. Financial corrections are append-only reversal or credit-note events; finalized amounts are not edited. Legacy `amount_paid` values are migrated into explicit payment and allocation records before the legacy columns are retired.

Order corrections and cancellation require specific grants, a reason and an append-only event containing the actor and changed values. A started or financially referenced order cannot be silently rewritten. Provider retries are deduplicated by the authenticated provider identity plus external order reference. The configured provider identity is server-controlled; it is never taken from the payload. Staff customer creation uses a generated normalized phone identity and a PostgreSQL unique index, so formatting variants cannot identify separate customer rows. Name matches are warnings only and require explicit separate-record confirmation; names alone never trigger automatic merges. Customer suggestions use name prefixes after two characters or phone prefixes after five digits. Order/customer list APIs use bounded pagination and supported filters. Hospital orders support audited split assignments to centres and prepared/dispatched/accepted quantities through the separate [Kitchen Operations module](modules/kitchen-operations.md). Individual order routing remains deferred; its queue is shared and centre-neutral.

The individual-order Route Handlers use explicit permission grants on the server; Super Admin is the owner-level authority and can delegate grants to other roles. Admin and Manager role names do not override a user's grants. Invoice generation requires the delegated `billing.create` grant and a deliberate request; payment posting/reversal, invoice credit notes, order correction/cancellation and reports use distinct grants. The provider route requires `ORDER_PROVIDER_TOKEN` bound to `ORDER_PROVIDER_NAME`, and reads at most the configured maximum body size while streaming. The authenticated provider name and external order reference form the retry key. Provider-specific mapping/signature/cancellation/settlement callbacks remain pending until the provider contract is selected. Provider checkout/payment is not an internal payment.

The individual billing panel lets staff review an in-screen draft bill before the owner-authorized action explicitly issues the invoice. The review is not a persisted draft-invoice record. An invoice records amount owed and its tax/discount snapshots only. A separate payment form posts receipts and allocations, including split payments and one payment allocated across multiple invoices; invoice outstanding is derived from the allocation ledger. Payment reversals and credit notes preserve the original posting and record an actor/reason. Tax precision is normalized before calculation and persistence; the applicable tax policy remains a client/accountant decision. The source report separates order totals, issued invoices and allocated receipts/outstanding. Hospital invoices may select confirmed or fulfilled orders, but staff must separately enter each billed quantity and rate plus the tax rate for every invoice; no configured rate or order quantity is silently reused. Hospital receipts and reversals are separate records. Hospital requested, confirmed and fulfilled meal counts remain distinct, and order transitions/corrections are appended to hospital order history. Supplier purchases are treated as actual purchases already incurred; supplier payables derive from posted purchases less allocated non-reversed payments. Advances are unsupported pending policy. Expense corrections are reversals. The supplier/purchase, expense, cashbook, dashboard, reports, payment and settings screens use PostgreSQL-backed APIs within the documented limits. Udhaar uses a PostgreSQL read model over existing invoice and payment records. The Cashbook keeps source transactions authoritative, adds cash/bank account attribution to new postings, stores immutable opening balances, and projects paired transfers and reversals. Historical account attribution is not guessed. See [Cashbook module](modules/cashbook.md) for tables, permissions and limits.

Local PostgreSQL provisioning, migration, seed usernames and setup are documented in [`local-database.md`](local-database.md). `.env.local` is ignored by Git and contains the generated app `DATABASE_URL`; never commit database credentials. The bootstrap accounts currently share a local-only initial password. Replace this bootstrap flow with invitations/forced rotation before production.

`lib/store.tsx` now holds authenticated-session state only; it does not load or save business data to browser storage. The supported operational UI calls the existing PostgreSQL Route Handlers, and errors do not silently fall back to mock business records. Hospital kitchen assignment uses explicitly configured centres; individual orders remain centre-neutral. Event catering uses its own PostgreSQL workflow for bookings, quotes, fulfillment, invoices, payments and corrections; it does not create hospital meal orders or inventory movements. Inventory remains deferred. The current module docs describe integrated UI-to-API paths and remaining limits. The backend audit is a dated snapshot; use the current module docs and code for present status. Future changes to persistence, authorization or module ownership should update this section in the same change.

## 2. Business and domain boundaries

### Customer identity

The third-party ordering platform owns cloud/online customer accounts, carts, checkout and customer-facing order history. DINEX also supports staff-entered individual mess orders. For operational selection, fulfillment, invoicing and reporting, DINEX may keep a minimal mess-customer record (display name, contact details where supplied, and optional provider customer reference); it must not provide customer login, cart, checkout, a customer portal or general CRM. Provider-originated orders retain provider order/customer references and the raw source identifier needed for reconciliation, while the normalized DINEX order is the source for internal kitchen and billing workflows. Do not assume that provider payment settlement or customer identity is authoritative for DINEX billing without an agreed integration contract.

### Service agreements and rates

`InstitutionalServiceAgreement` captures hospital/contracting-organization service terms: agreement number, effective dates, billing frequency, payment terms, permitted locations/meal slots, default discount, status, and a versioned billable-quantity policy. `InstitutionalRate` belongs to an agreement, is effective-dated, and may be scoped by location, meal slot, menu item, portion/service, day type and currency. An institutional service order snapshots the selected agreement/rate. Rate updates never rewrite historical order or invoice prices.

### Service orders and meal-slot grouping

An institutional `ServiceOrder` represents one hospital/contracting party, service date and meal slot. It contains one or more item/portion lines. A hospital's Tea, Breakfast, Lunch, Evening tea and Dinner orders for the date are separate service orders. An optional `ServiceDayBatch` groups related orders for a daily overview or operational intake; it is not itself the billable order. Billing-period selection can aggregate eligible orders from many days and meal slots into one hospital invoice.

An individual `MessOrder` represents one mess customer, service date and one of the same five meal slots, with one or more menu/custom-dish lines. It records `source` (`staff` or `provider`), optional `provider_order_id` and provider customer reference, item description, positive quantity and the unit rate agreed at entry/import. A unique provider/source order key makes repeated webhook delivery idempotent. Staff and provider adapters normalize to the same command and persistence model; channel-specific mapping/validation happens at the boundary, while order validation, line snapshots and lifecycle handling are shared. Hospital service orders remain a distinct type and preserve the existing hospital workflow and billing granularity.

The normalized individual order feeds the same order list, kitchen queue, order-linked billing and reporting query path regardless of source. Source remains visible and filterable for reconciliation. Provider payment data is not automatically treated as an internal payment/allocation until the provider's settlement contract is agreed. The current deployment has no provider selected or credentials configured, so provider connectivity remains pending; the documented authenticated intake contract is the integration seam, not a claim of live provider connectivity. Custom dish lines retain entered description and rate snapshots and do not create or mutate the shared dish catalogue.

An order line tracks the independent quantities `requested`, `confirmed`, `prepared`, `dispatched`, and `accepted` (all nullable until that milestone occurs). Each value change is a revision/event with actor, timestamp, reason and approval where required. The contract configures a `billable_quantity_basis`: accepted, dispatched, confirmed, or another explicitly approved basis. There is no universal default to infer from the UI. A delivery discrepancy records dispatched versus accepted quantity and reason. A difference after kitchen work starts requires a configured permission/approval; it does not silently replace the original quantity or erase food already prepared.

### Kitchen Operations and fulfillment

Kitchen Operations is a distinct module. A `KitchenAssignment` links a service order/line and quantity to a preparation location, with assignment history. One order can be split across multiple centres, and reassignment preserves the old allocation and reason. Preparation records, dispatch records and delivery/acceptance records reference the assignment, actor, time, quantities and evidence/notes. The order's intended destination, preparation location, dispatch origin, delivery destination and stock location are different fields/relationships; `location_id` on an order is not the fulfillment model.

### Recurring meal plans (out of current scope)

Do not build DINEX-managed person-based recurring plans while the third-party platform owns customer identities and online ordering. Provider-supported subscriptions may remain external. Individual one-time mess orders are in scope; if the client later approves an institutional recurring schedule, represent it as daily service orders and confirm its billing policy before implementation.

## 3. Production architecture

Begin with one deployable **modular monolith**: a structured API, one PostgreSQL database, explicit module ownership and ACID transactions for financial posting. Do not start with microservices. Modules communicate through application services/commands; a module never writes another module's tables directly. Use an outbox for post-commit notifications, reports and document jobs.

| Module | Owns |
|---|---|
| Application / Identity & Access | Web UI, sessions, users, role grants, permissions |
| Organisation | Business, locations, timezone, operating settings |
| Institutional Accounts & Agreements | Hospital/contracting organization contacts, service agreements, effective-dated rates; online customer identity remains with external provider |
| Menu | Templates, schedules, entries, hospital-specific menus, publication history and availability overrides |
| Orders | Service orders/lines, source, quantity revisions, plan generation and order lifecycle |
| Kitchen Operations | Assignments, preparation, dispatch, delivery, acceptance and discrepancies |
| Billing | Billing run/period, invoice aggregation, invoice snapshots, taxes, credit notes and numbering |
| Payments & Party Ledgers | Receipts, supplier disbursements, allocations, advances, refunds/reversals and party transaction history |
| Procurement | Suppliers, purchase orders/records and receiving |
| Inventory | Units/conversions, stock movement journal, transfers, adjustments, wastage and balances projection |
| Expenses | Expense entries, categories and cash account records |
| Reporting | Read-only operational, sales, collection, receivable, payable and stock projections |
| Audit | Server-generated actor/action/entity/reason/change records |

### Suggested stack and deployment

- Frontend: Next.js App Router + React + TypeScript; typed API client, reusable design system, realistic API-shaped mock data while modules are developed separately.
- Backend: NestJS or another structured TypeScript REST framework; OpenAPI contract and runtime input validation.
- Persistence: PostgreSQL, UUID keys, migrations, foreign keys, check/unique constraints, integer paise for monetary values.
- Jobs: PostgreSQL-backed queue initially; idempotent work for recurring orders, exports, PDF generation and later notifications. Add Redis only when measured demand merits it.
- Files: private S3-compatible object store when invoice PDFs and receipt attachments need durable storage.
- Run stateless API replicas behind TLS load balancing, managed PostgreSQL in a private network, CDN for static assets, encrypted backups, structured logs, metrics and error tracking. Separate dev/staging/prod data and secrets.

## 4. Service fulfillment lifecycle

```mermaid
flowchart LR
  Agreement[Service agreement and rates] --> Request[Meal-slot service order]
  Request --> Confirm[Quantity confirmation and revision]
  Confirm --> Assign[Kitchen assignment: one or more centres]
  Assign --> Prepare[Preparation records]
  Prepare --> Dispatch[Dispatch records]
  Dispatch --> Accept[Delivery and accepted quantity]
  Accept --> Discrepancy{Discrepancy?}
  Discrepancy -->|No| Eligible[Eligible service line]
  Discrepancy -->|Yes| Review[Reason and approval]
  Review --> Eligible
  Eligible --> Run[Billing-period run]
  Run --> Invoice[Finalized invoice snapshot]
  Invoice --> Allocation[Payment allocation]
  Allocation --> Ledger[Party ledger and reports]
```

Suggested order state history: Draft → Submitted → Confirmed → In preparation → Dispatched → Delivered/Accepted → Completed, with explicit Rejected/Cancelled terminal states. These states do not replace per-line quantity milestones. The server enforces allowed transitions and captures who/when/reason. The customer agreement policy controls quantity-change cutoff, billable basis, discrepancy approval and late cancellation treatment. Until those terms are confirmed, configure policies and require a finance/owner decision at invoice preview; never silently choose a billable quantity.

## 5. Billing and money invariants

### Billing-period aggregation versus invoice

`BillingRun` selects completed/eligible service lines for one bill-to customer and a period, validates agreement/rates/quantity basis, presents exceptions and creates invoice lines. A hospital invoice may contain multiple dates and meal slots. Multiple-hospital consolidated **reporting** is supported. Consolidated **invoicing** across multiple customers is prohibited unless an explicit legal bill-to/payer relationship and allocation rules exist; a normal invoice has one customer. A run records included/excluded source lines and the rule/version used so it can be explained later.

### Invoice immutability and corrections

Invoice draft is editable. Finalization locks customer identity/address snapshot, service period, source service lines, descriptions, billable quantities, unit rates, discounts, tax basis/rate/amount, rounding policy, totals, due date, agreement/rate references, actor/time and unique invoice number. Finalized financial values are immutable. Corrections are separate credit notes, debit adjustments or cancellation/reversal records with reason, actor and reference to the original; no hard delete or in-place rewrite.

Invoice numbering uses a database sequence/locked numbering row scoped by business (and, if required, fiscal year/series) in the same finalization transaction. A unique constraint is the last defense against concurrent duplicates. Draft number reservation is avoided unless there is a defined gap policy.

### Payments, allocations and party ledger

A payment is independent of invoices. One customer payment can allocate to multiple invoices, and one invoice can receive multiple allocations. Validation occurs in a serializable/locked transaction so allocations cannot exceed payment unallocated amount or invoice outstanding amount. Example: ₹20,000 to invoice A + ₹20,000 to invoice B from one ₹40,000 payment leaves ₹10,000 due on a ₹30,000 invoice B. The remainder may remain unallocated as customer advance/credit. Support duplicate reference checks, controlled method correction, reversal, refunds and payment cancellation as compensating transactions. Do not make invoice status the financial source of truth; derive settlement state from invoice amount, credit notes and active allocations.

The initial ledger is a **party receivable/payable subledger and transaction history**, not a full double-entry general ledger or accounting ERP. Invoice finalization, payment allocation, supplier purchase, disbursement, refund and reversal create immutable linked entries. Customer and supplier balances are derived or cached as rebuildable projections, never independently edited. Preserve the source transaction key and enforce idempotency to prevent duplicate ledger posting.

Centralize all authoritative money math in a tested billing domain service. Store payable amounts as integer paise; rates/quantities may be decimal with defined precision. Define currency, quantity precision, whether tax is computed per line or invoice, discount ordering, tax-on-discount basis, half-up/half-even rounding and whether rounding occurs per line or invoice. Do not let frontend totals become authoritative. Configure GST only after accountant confirmation.

## 6. Procurement and inventory model

Purchasing distinguishes purchase/order quantities from received quantities. `Purchase`/`PurchaseLine` records supplier intent, unit, price and receiving location; `GoodsReceipt`/`GoodsReceiptLine` records actual accepted quantities and discrepancies. Only posted receipts create stock-in movements. A purchase can be split across two kitchens through receipts or transfers.

Inventory is a movement journal, not an editable number:

| Entity | Purpose |
|---|---|
| `ingredients`, `units_of_measure` | Ingredient master, base units and conversions |
| `stock_movements` | Immutable signed base-unit movement with source, actor, time, location and reason |
| `stock_transfers`, `stock_transfer_lines` | Paired issue/receipt between location stock accounts; in-transit state if needed |
| `stock_adjustments`, `stock_adjustment_lines` | Count correction, damage or wastage with approval and reason |
| `stock_balances` | Rebuildable projection keyed by ingredient + location + stock status |

Every movement stores original transaction quantity/unit and conversion factor/version plus normalized base quantity. Track receipts, transfers, adjustments, wastage and (later) consumption as distinct movement reasons. A movement reversal is a new compensating movement. A physical count creates an adjustment workflow, not direct balance edits. Start without recipes/automatic ingredient consumption; add only after stock receiving and transfers are dependable.

## 7. Menu scheduling and public ordering

Separate reusable `MenuTemplate`, dated `MenuSchedule`, date/weekday-specific `MenuEntry`, publication version/history, and temporary `AvailabilityOverride`. Entries reference meal slot, sellable item, portion/service and optionally customer group/customer/agreement. Hospital-specific menus can coexist with general mess menus. Publishing snapshots the menu version customers could see; changing a future schedule or current availability does not rewrite historical orders. Public projection returns only published menu, allowed public price and availability; it never exposes internal hospital rates or account data. Public orders are rate-limited and default to Pending staff approval until business policy says otherwise.

## 8. Core schema proposal

All records are scoped to `business_id`; operational records carry relevant locations via relationships. Use soft deactivation for reference records, not hard deletion of referenced business/financial records.

```mermaid
erDiagram
  BUSINESS ||--o{ LOCATION : owns
  BUSINESS ||--o{ CUSTOMER : serves
  CUSTOMER ||--o| HOSPITAL_PROFILE : subtype
  CUSTOMER ||--o| INDIVIDUAL_PROFILE : subtype
  CUSTOMER ||--o{ CUSTOMER_CONTACT : has
  CUSTOMER ||--o{ SERVICE_AGREEMENT : signs
  SERVICE_AGREEMENT ||--o{ CUSTOMER_RATE : prices
  CUSTOMER ||--o{ RECURRING_MEAL_PLAN : subscribes
  RECURRING_MEAL_PLAN ||--o{ SERVICE_ORDER : generates
  CUSTOMER ||--o{ SERVICE_ORDER : requests
  SERVICE_ORDER ||--|{ SERVICE_ORDER_LINE : includes
  SERVICE_ORDER ||--o{ QUANTITY_REVISION : changes
  SERVICE_ORDER_LINE ||--o{ KITCHEN_ASSIGNMENT : fulfills
  KITCHEN_ASSIGNMENT ||--o{ PREPARATION_RECORD : prepares
  KITCHEN_ASSIGNMENT ||--o{ DISPATCH_RECORD : dispatches
  DISPATCH_RECORD ||--o{ DELIVERY_RECORD : accepts
  CUSTOMER ||--o{ BILLING_RUN : billed
  BILLING_RUN ||--o{ INVOICE : produces
  INVOICE ||--|{ INVOICE_LINE : snapshots
  PAYMENT ||--o{ PAYMENT_ALLOCATION : allocates
  INVOICE ||--o{ PAYMENT_ALLOCATION : settles
  SUPPLIER ||--o{ PURCHASE : receives
  PURCHASE ||--o{ GOODS_RECEIPT : fulfilled
  GOODS_RECEIPT ||--o{ STOCK_MOVEMENT : posts
  INGREDIENT ||--o{ STOCK_MOVEMENT : moves
  LOCATION ||--o{ STOCK_MOVEMENT : holds
  STOCK_TRANSFER ||--|{ STOCK_MOVEMENT : posts
  CUSTOMER ||--o{ PARTY_LEDGER_ENTRY : activity
  SUPPLIER ||--o{ PARTY_LEDGER_ENTRY : activity
```

Target business tables: `businesses`, `locations`, `users`, `roles`, `permissions`, `user_roles`, `role_permissions`, `customers` (institutional parties plus minimal operational mess-customer references), `hospital_profiles`, `customer_contacts`, `customer_service_agreements`, `customer_rates`, `meal_slots`, `menu_items`, `menu_templates`, `menu_schedules`, `menu_entries`, `menu_publications`, `availability_overrides`, `service_day_batches`, `service_orders`, `service_order_lines`, `order_quantity_revisions`, `order_status_history`, `kitchen_assignments`, `preparation_records`, `dispatch_records`, `delivery_records`, `delivery_discrepancies`, `billing_runs`, `invoices`, `invoice_lines`, `invoice_tax_lines`, `invoice_adjustments`, `credit_notes`, `invoice_number_sequences`, `payments`, `payment_allocations`, `refunds`, `suppliers`, `purchases`, `purchase_lines`, `goods_receipts`, `goods_receipt_lines`, `supplier_payments`, `supplier_payment_allocations`, `party_ledger_entries`, `ingredients`, `units_of_measure`, `unit_conversions`, `stock_movements`, `stock_transfers`, `stock_adjustments`, `stock_balances`, `expenses`, `expense_categories`, `audit_events`, and `outbox_events`. The current implementation also has the interim `dinex_individual_*` tables documented above; any later convergence with institutional tables/invoices requires an explicit migration.

Every mutable operational record includes created/updated actor/time and optimistic version. Finalized records include finalizer/time and source snapshots. Important uniqueness includes customer/business external identifiers where present, recurring plan + service date + slot generation key, payment provider/reference when supplied, and business + invoice series + invoice number. Use foreign keys and check constraints for nonnegative quantities/amounts and valid effective date ranges.

## 9. API and frontend contracts

Version REST endpoints under `/api/v1`, publish OpenAPI schemas, validate input at the boundary, use cursor pagination and idempotency keys for retryable writes. Query endpoints are read projections; mutation endpoints express business intent rather than generic table CRUD.

| Capability | Example commands/queries |
|---|---|
| Customer/agreement | `POST /customers`, `/customers/{id}/agreements`, `/agreements/{id}/rates` |
| Menu | `POST /menu-schedules`, `/menu-schedules/{id}/publish`; `GET /public/menu?date=...&customerGroup=...` |
| Service | `POST /service-orders`, `/service-orders/{id}/confirm-quantities`, `/service-orders/{id}/revisions` |
| Kitchen | `POST /service-orders/{id}/assignments`, `/assignments/{id}/preparations`, `/dispatches`, `/deliveries` |
| Billing | `POST /billing-runs`, `/billing-runs/{id}/preview`, `/billing-runs/{id}/finalize`, `/invoices/{id}/credit-notes` |
| Payments | `POST /payments`, `/payments/{id}/allocations`, `/payments/{id}/refunds`, `GET /customers/{id}/ledger` |
| Procurement/stock | `POST /purchases`, `/purchases/{id}/receipts`, `/stock-transfers`, `/stock-adjustments`, `GET /stock-balances` |
| Reports | `GET /reports/sales`, `/reports/meal-quantities`, `/reports/receivables`, `/reports/payables`, `/reports/stock` |

Frontend modules use API-shaped TypeScript types and a replaceable repository/client interface. They must not access database assumptions directly. While backend work is separate, mock adapters return the same response types and realistic fixtures (multiple meal slots, split kitchen assignments, quantity discrepancy, partial payment, unallocated advance, unit conversion). Keep mock-only behavior visibly identified and swappable by configuration; do not create a second frontend financial rules engine.

## 10. Security, staff permissions and audit

Use server-managed secure sessions or short-lived tokens with rotation. Authorize every API action on the server with business and allowed-location scope. UI-hidden buttons are not controls. Role templates (Owner, Billing, Order Entry, Kitchen, Purchase/Stock) are configurable grants, not hard-coded authority. Permissions distinguish `order.create`, `quantity.confirm`, `quantity.override_after_preparation`, `kitchen.prepare`, `dispatch.record`, `delivery.accept`, `invoice.preview`, `invoice.finalize`, `invoice.credit_note`, `payment.record`, `payment.allocate`, `payment.reverse`, `purchase.receive`, `stock.transfer`, `stock.adjust`, `expense.record`, `report.view`, and `user.manage`.

Suggested default boundaries: Kitchen can see assigned work and record preparation/dispatch; it cannot finalize invoices or record money. Billing can create/preview invoices and record/allocate payments but cannot silently alter finalized invoices. Purchase staff can record purchases/receipts and propose stock adjustments. Owner-level correction authority creates reversals/credit notes and requires reason; it never erases history. Exact grants remain configurable.

The backend emits audit events within the transaction for quantity revisions, assignment changes, preparation/dispatch/delivery discrepancies, billing finalization/corrections, payment allocation/reversal, purchase receiving, stock adjustment/transfer, menu publication and permission changes. Capture actor, timestamp, entity, action, reason and before/after summary. Avoid secrets and unnecessary personal data in logs. Public menu/order endpoints are isolated, price-validated server-side and rate-limited.

## 11. Reliability, scale and operations

Begin with one stateless API fleet, one managed PostgreSQL primary, CDN/static hosting, private object storage and a job worker. Index business and time/location access paths such as `(business_id, service_date, meal_slot)`, `(business_id, status, service_date)`, `(business_id, customer_id, invoice_date)`, `(business_id, agreement_id, effective_from)`, and `(business_id, ingredient_id, location_id, occurred_at)`. Add indexes from observed query plans. Use pooling, short write transactions and asynchronous PDF/report generation. Cache only public-safe/read projections with explicit invalidation. Reporting replicas or time partitioning are later options after measured load. Extract services only for demonstrated scaling, team ownership or availability needs.

Use encrypted managed backups with point-in-time recovery, set RPO/RTO with owners and perform restore drills. Apply forward migrations through CI, preserve rollback compatibility and promote the same artifact from staging to production. Monitor API latency/errors, DB saturation/locks, queue age/retries, invoice/payment posting failures, storage, and backup/restore status. Background tasks are idempotent and reprocessable. Offline support starts with queueing order requests as unconfirmed drafts; financial writes remain online and server-confirmed, avoiding multi-device financial conflict resolution.

## 12. Non-functional and financial integrity targets

- Responsive keyboard-accessible forms and operational screens; clear validation and discrepancy states.
- Typical API/list response p95 target under 500 ms at expected load, excluding exports; confirm actual load and availability target.
- Financial writes are ACID; no over-allocation, duplicate invoice number or duplicate plan-generated daily order.
- Finalized invoices, payment events and stock movements are immutable; corrections are linked compensating records.
- Data export supports date, customer, location and status filters; statement/invoice PDF uses stored snapshots.
- Recovery objectives and retention are explicitly approved; backups are restore-tested.

Must-test financial/service scenarios before production: partial and multi-invoice payment allocations; advance then later allocation; payment reversal/refund; partial receipt and supplier payable; prepared 120 versus accepted 105 under each configured billable basis; change after prep starts; one service order split across two kitchens; kitchen reassignment; a rate changing between service periods without changing history; concurrent invoice finalization; duplicate recurring plan generation; purchase in cases converted to kg; transfer and wastage movements balancing by location; customer ledger recomputation.

## 13. Decisions and open business questions

Architecture can model choices, but the system must not invent commercial policy. Resolve these before enabling production billing/fulfillment behavior:

1. **Billable quantity:** confirmed, prepared, dispatched or actually delivered/accepted? What happens when food was prepared but rejected?
2. **Hospital agreements:** fixed meal rates or rates by meal/day/location/portion? What cutoffs and notice apply to rate changes?
3. **Kitchen allocation:** can one slot's quantity be split across centres, and who approves reassignment?
4. **Individual plans:** fixed monthly charge or charge on meals consumed? Are skip dates and meal cancellations allowed, and until when?
5. **Stock ownership:** separate stock by kitchen or shared/in-transit stock? Who confirms receipt, wastage and transfers?
6. **Billing:** daily/weekly/monthly per customer; are consolidated requests reports only or a legal payer arrangement? What GST/tax rules and rounding does the accountant approve?
7. **Payments:** allocation order, advances, refund approval, duplicate reference policy and supplier payment practice?
8. **Public menu/order:** show prices? Which customer-specific menus are public? Is every public order staff-approved?

Keep these as configurable/versioned policy records with no silent default where the decision changes amount or liability. Demo data is not a business policy.

## 14. Delivery roadmap

1. App foundation and contracts: shell, design system, API-shaped types, mock adapter and CI.
2. Hospital/institutional party profiles, service agreements, rates and locations; retain only minimal operational mess-customer fields for individual orders.
3. Menu templates, dated schedules, customer-specific entries and publication history.
4. Service orders, line quantities, revisions and recurring-plan generation.
5. Kitchen Operations: split assignments, preparation, dispatch, delivery and discrepancy approval.
6. Billing runs, quantity/rate snapshot, invoice finalization, sequence concurrency and credit notes.
7. Payments, multi-invoice allocations, advances, refunds/reversals and party subledgers.
8. Purchases, goods receiving, supplier credit, expenses, stock conversions/transfers/adjustments.
9. Reports, imports from existing spreadsheets/notebooks, notifications and offline draft order capture.

Prioritize order-to-delivery-to-invoice accuracy before expanding CRUD breadth. Import is a controlled, previewable process with field mapping, duplicate detection, validation report and source-file/audit reference. Keep full accounting, recipe costing, automated consumption and microservices out of the initial scope.

## 15. Requirement traceability

| Requirement area | Owning module |
|---|---|
| Hospitals/contracting organizations, institutional rates and contacts | Institutional Accounts & Agreements |
| Meal slots, scheduled and customer-specific menus, public access | Menu |
| Hospital and individual requests, sources and quantity revisions | Orders |
| Preparation, split kitchen allocation, dispatch and accepted delivery | Kitchen Operations |
| Period aggregation, taxes, discounts, invoice printing/corrections | Billing |
| Partial payments, advances, refunds, allocation, customer balances | Payments & Party Ledgers |
| Supplier credit, purchases, receiving and payable balance | Procurement + Payments & Party Ledgers |
| Expenses/petty cash | Expenses |
| Ingredients, receipts, transfers, adjustments, low-stock views | Inventory |
| Users, permissions, action history | Identity & Access + Audit |
| Dashboards and operational/financial reports | Reporting |
| Multiple kitchens, assignments and per-location stock | Organisation + Kitchen Operations + Inventory |

This blueprint is implementation-ready at the boundary and invariant level. Exact billing and operational policy still depends on the eight client decisions above; the schema must preserve those choices without fabricating answers.
