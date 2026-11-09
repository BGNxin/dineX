# DINEX Architecture

**Status:** Proposed production architecture, paired with a local-first MVP.  
**Date:** 9 November 2026  
**Scope:** Hospital catering, individual meal orders, kitchens, purchasing, billing and basic stock.

## 1. Product direction and reference patterns

DINEX should feel like one coordinated operating system: the team can move from menu and order intake to kitchen execution, billing, purchasing, stock and reporting without copying records between modules. Petpooja publicly describes connected cloud billing, inventory, CRM, menu management, a central-kitchen module, online ordering and reports. BGNx describes RetailB as connecting billing, inventory, purchasing, customers, suppliers, financial records and reporting. DINEX adopts the connected-module principle and the operational visibility those product families emphasize.

DINEX adapts these patterns to meal-service operations: scheduled menus and five configurable meal slots, hospital quantity confirmation and revisions, kitchen assignment and delivery, periodic hospital billing, one-off individual orders, supplier Udhaar and simple ingredient stock. It does not assume that restaurant table service, a full retail accounting package, automated recipes or every advanced feature in either reference product belongs in the first release.

Reference pages: [Petpooja POS](https://www.petpooja.com/poss), [Petpooja US product features](https://www.petpooja.com/us/poss), [RetailB by BGNx](https://bgnx.in/product/retailb/), [BGNx RetailB overview](https://bgnx.in/retailb/). These are public product descriptions used for workflow inspiration; they do not imply affiliation or compatibility.

## 2. Architecture goals and constraints

- Keep orders, invoices, payments and ledger entries as separate records and lifecycles.
- Protect financial history: rates and descriptions are snapshotted on invoice lines; corrections use reversals/credit notes, not silent edits.
- Make day-to-day flows fast for billing and kitchen staff on desktop and phone.
- Support two cooking centres now and additional locations later, while treating them as locations in one business rather than separate tenants.
- Keep the initial service deployable and operable by a small team; grow from a modular monolith before considering service extraction.
- Make reports reproducible from source transactions, with explicit dates, statuses and location filters.
- Isolate public menu and order submission from private customer prices, account balances and operations.

**Current prototype boundary:** `index.html` and `app.js` use browser-local storage and demo seed data. They demonstrate core screens and CRUD flows but do not provide shared access, server-side permission enforcement, durable backups, transactional financial guarantees, production authentication, authoritative audit history or multi-device synchronization. The production design below is the target for replacing that persistence layer.

## 3. Recommended system context

```mermaid
flowchart LR
  Staff[Owners and staff] --> Web[Responsive DINEX web app]
  Public[Customers] --> PublicWeb[Public menu and order page]
  Web --> API[DINEX application API]
  PublicWeb --> API
  API --> DB[(PostgreSQL)]
  API --> Files[Private object storage: invoice PDFs and attachments]
  API --> Jobs[Background job runner]
  Jobs --> DB
  Jobs --> Mail[Email / messaging adapter, later]
  API --> Audit[Audit event records]
```

The browser is a presentation client, not a trusted financial authority. The API validates permissions, workflow transitions and amounts. PostgreSQL is the source of truth. A job runner handles exports, statement/PDF generation and future notifications without delaying order entry. External payments and WhatsApp are deferred until a provider and reconciliation workflow are selected.

## 4. Application architecture

Start with a **modular monolith**: one deployable API and one relational database, with enforced module ownership and explicit application interfaces. This is simpler to deploy than microservices and preserves transactional integrity across invoice/payment operations. Keep module code organized so a high-volume or independently operated capability can be extracted later if evidence supports it.

### Suggested production stack

- **Web:** TypeScript, React, Vite; responsive component system and typed API client. Keep forms, tables and role-aware navigation consistent. Server-derived permissions control actions.
- **API:** TypeScript with NestJS (or an equivalent structured Node framework), REST/JSON, OpenAPI contract, schema validation at every boundary.
- **Data:** PostgreSQL, migrations in source control, UUID primary keys, integer paise for monetary amounts, explicit `numeric` where calculations require it, foreign keys and unique constraints.
- **Jobs/cache:** PostgreSQL-backed job queue initially; Redis only when measured workload or concurrency makes it useful. Jobs are idempotent and retryable.
- **Files:** S3-compatible private object storage for receipts and generated PDFs; signed access URLs and retention rules.
- **Operations:** Docker images, managed PostgreSQL, TLS reverse proxy, CI checks, centralized structured logs, error tracking, metrics and automated encrypted backups.

These are recommended implementation choices, not prerequisites for the current static MVP.

### Module boundaries

| Module | Owns | Must not own |
|---|---|---|
| Identity & Access | Users, roles, permission grants, sessions | Business transaction rules |
| Organisation | Business profile, locations, operational settings | Customer balances |
| Customer | Hospitals, individual customers, contacts, effective-dated rates | Invoices and payments |
| Menu | Meal slots, items, schedules, availability, public projection | Ingredient stock |
| Orders | Order header/lines, source, revisions, assignments, fulfillment | Invoice balance/payment state |
| Billing | Invoice, invoice lines, tax snapshots, credit notes, numbering | Order lifecycle |
| Payments & Ledger | Customer/supplier payment, allocation, append-only ledger entries | Editable balance fields |
| Procurement | Suppliers, purchases, supplier payment allocation | Customer receivables |
| Expenses | Expense, category, cash account | Purchase lines |
| Inventory | Ingredients, units, location balance and movement journal | Sellable menu price |
| Reporting | Read-only projections and exports | Authoritative transaction writes |
| Audit | Actor, action, entity, change metadata | Business state ownership |

Modules call one another through application services/commands. No module writes another module's tables directly. Cross-module work that needs atomicity uses an application-layer transaction and domain service; noncritical side effects use an outbox event.

## 5. Core business flows

### Hospital meal service

1. An authorized operator creates an order for a hospital, service date, meal slot, location and requested quantity.
2. Quantity confirmation creates a revision record with before/after values, actor, timestamp and reason. Confirmed/final quantities remain explicit.
3. Kitchen work moves through controlled states, such as Submitted → Confirmed → In preparation → Dispatched → Delivered → Completed. Individual orders may use a shorter path. Cancellation/rejection are explicit terminal states.
4. Billing selects completed/eligible service lines over the hospital billing period, snapshots name, quantity, unit rate, discount and tax, then finalizes a uniquely numbered invoice.
5. Payments are separate records, allocated to one or more invoices. A payment may remain unapplied as customer credit.
6. Ledger entries and reporting projections update in the same database transaction as the source financial operation.

### Individual order

Staff or public intake creates an individual order with a source marker (staff, phone, WhatsApp, public menu, other). Public submissions default to Pending approval. Staff confirmation validates availability, customer details, service slot, delivery location and price snapshot before acceptance. Order status and payment status are independent.

### Supplier purchase

A purchase records supplier, receiving location, lines, units, rates, tax and paid amount. It creates a payable for the unpaid portion and stock-in movements for stocked ingredients. Supplier payments are separately recorded and allocated. The supplier balance is reconstructed from purchases, payments, advances and approved adjustments.

### Public menu

The public endpoint returns only published menu items, availability, public prices when enabled, meal slot and schedule. It never serializes internal rates, customer information or account data. Order submission is rate-limited, validated and requires staff approval by default until the business confirms a different policy.

## 6. Data model proposal

Every business-owned record carries `business_id`; location-dependent records also carry `location_id`. Use foreign keys and check constraints; do not store independently editable customer/supplier balance fields.

```mermaid
erDiagram
  BUSINESS ||--o{ LOCATION : operates
  BUSINESS ||--o{ USER : employs
  HOSPITAL ||--o{ CUSTOMER_RATE : agrees
  CUSTOMER ||--o{ CUSTOMER_RATE : agrees
  LOCATION ||--o{ MENU : serves
  MENU ||--o{ MENU_ENTRY : contains
  MENU_ITEM ||--o{ MENU_ENTRY : listed
  HOSPITAL ||--o{ ORDER : places
  CUSTOMER ||--o{ ORDER : places
  LOCATION ||--o{ ORDER : prepares
  ORDER ||--|{ ORDER_LINE : contains
  ORDER_LINE ||--o{ ORDER_REVISION : revises
  ORDER ||--o{ INVOICE_LINE : billed
  INVOICE ||--|{ INVOICE_LINE : contains
  CUSTOMER ||--o{ INVOICE : receives
  INVOICE ||--o{ PAYMENT_ALLOCATION : settled_by
  PAYMENT ||--o{ PAYMENT_ALLOCATION : allocates
  SUPPLIER ||--o{ PURCHASE : supplies
  PURCHASE ||--|{ PURCHASE_LINE : contains
  SUPPLIER ||--o{ SUPPLIER_PAYMENT : receives
  INGREDIENT ||--o{ STOCK_MOVEMENT : moves
  LOCATION ||--o{ STOCK_MOVEMENT : stores
```

### Important tables and constraints

- `businesses`, `locations`, `users`, `roles`, `permissions`, `user_roles`, `role_permissions`, `audit_events`.
- `hospitals`, `customers`, `customer_contacts`, `customer_rates` (effective date range, meal/service scope, currency).
- `meal_slots` (seed Tea, Breakfast, Lunch, Evening tea, Dinner; configurable and ordered), `menu_items`, `menus`, `menu_entries`, `item_availability`.
- `orders`, `order_lines`, `order_revisions`, `order_status_history`, `delivery_records`; line-level quantities (`requested`, `confirmed`, `prepared`, `dispatched`, `delivered`) remain separately nullable where applicable.
- `invoices`, `invoice_lines`, `invoice_tax_lines`, `invoice_adjustments`, `invoice_number_sequences`, `credit_notes`. Finalized lines hold description, quantity, unit rate, discount, tax basis/rate/amount and totals as a historical snapshot.
- `payments`, `payment_allocations`, `ledger_entries`; unique provider/reference key where applicable; payment allocations cannot exceed payment unallocated amount or invoice outstanding amount.
- `suppliers`, `purchases`, `purchase_lines`, `supplier_payments`, `supplier_payment_allocations`, `supplier_ledger_entries`.
- `expenses`, `expense_categories`, `cash_accounts`.
- `ingredients`, `units_of_measure`, `stock_movements`, optional `stock_balances` projection. Movement records are authoritative; balance rows are rebuildable.

Use `created_at`, `updated_at`, `created_by`, and optimistic `version` on mutable operational entities. Financial source records also include `finalized_at`, `finalized_by`, status and reversal references. Avoid hard deletion of finalized financial records. Store amounts in integer paise in the API/database where practical; define rounding and tax calculation rules centrally. Confirm GST treatment and rounding with the client's accountant before production tax configuration.

### Ledger model

Ledger entries are append-only, signed or debit/credit records linked to their source transaction and party. Customer invoice finalization debits receivables; payment allocation credits receivables; credit notes/reversals create linked entries. Supplier credit purchase increases payable; supplier payment reduces payable. A running balance is computed by date/reference or materialized as a rebuildable projection. Enforce uniqueness on source transaction + ledger type to prevent duplicate posting.

## 7. API shape

Version endpoints under `/api/v1`. Use authenticated REST commands for writes and paginated query endpoints for lists. Return typed errors and use idempotency keys for operations that clients may retry.

| Area | Example endpoints |
|---|---|
| Auth/users | `POST /auth/session`, `GET /me`, `GET/POST /users`, `PUT /users/{id}/roles` |
| Hospitals/customers | `GET/POST /hospitals`, `GET/POST /customers`, `POST /customers/{id}/rates` |
| Menu | `GET /public/menu?date=...`, `GET/POST /menus`, `POST /menus/{id}/publish`, `PATCH /menu-items/{id}/availability` |
| Orders | `GET/POST /orders`, `POST /orders/{id}/confirm`, `POST /orders/{id}/revisions`, `POST /orders/{id}/transition`, `POST /public/orders` |
| Billing | `GET/POST /invoices`, `POST /invoices/from-orders`, `POST /invoices/{id}/finalize`, `POST /invoices/{id}/credit-notes`, `GET /invoices/{id}/print` |
| Payments | `GET/POST /payments`, `POST /payments/{id}/allocations`, `GET /customers/{id}/ledger` |
| Procurement | `GET/POST /suppliers`, `GET/POST /purchases`, `POST /supplier-payments`, `GET /suppliers/{id}/ledger` |
| Expenses/stock | `GET/POST /expenses`, `GET/POST /ingredients`, `POST /stock-adjustments`, `GET /stock-movements` |
| Reports | `GET /reports/sales`, `/reports/collections`, `/reports/receivables`, `/reports/payables`, `/reports/stock` |

List APIs require `limit` and cursor pagination, plus validated filters for date, location, customer, status and meal slot. Reporting definitions and timezone use the configured business timezone. Invoice finalization, payment allocation and purchase posting execute as ACID transactions. Outbox events publish PDF/report jobs only after commit.

## 8. Authorization, privacy and audit

- Use secure server-managed sessions or short-lived access tokens with rotating refresh tokens; protect cookies with `HttpOnly`, `Secure`, and appropriate `SameSite` settings.
- Enforce permission checks in the API for every query and command, scoped by business and allowed location. UI visibility is a convenience only.
- Define permissions by action (view/create/edit/confirm/finalize/cancel/allocate/manage users/reports/stock), not only role labels. Seed Owner/Admin, Billing, Order Entry, Kitchen and Purchase/Stock roles as editable role templates.
- Keep public menu queries separate from staff API projections. Rate-limit and validate public order forms, prevent price tampering by server-side menu/rate lookup, and require approval before acceptance.
- Audit invoice finalization/cancellation, payment creation/allocation, order quantity changes, menu publication, purchases, stock adjustments and role changes with actor, timestamp, entity ID, reason and before/after summary. Avoid logging secrets or unnecessary personal data.
- Encrypt transport and managed storage, protect backups, use least-privilege service credentials, and define data retention and access review.

## 9. Performance and scaling

Start with one stateless API deployment and managed PostgreSQL. Add a CDN for static web assets and public menu caching. Use indexes for `(business_id, service_date)`, `(business_id, status, service_date)`, `(business_id, customer_id, invoice_date)`, `(business_id, supplier_id, purchase_date)`, and foreign-key joins. Add indexes only from query plans and observed workload.

Use cursor pagination for operational lists, server-side filtering, short transactions, connection pooling and background generation for large reports/PDFs. Cache only derived or public-safe data with clear invalidation. Track query latency, slow queries, queue age, error rates and database capacity. Partition high-volume audit/ledger tables by time only when actual volume warrants it. Read replicas are a later option for reporting pressure; preserve primary reads for financial writes. Extract a module into a service only when scaling, ownership or availability constraints justify the distributed transaction and operations cost.

## 10. Reliability and recovery

- Managed PostgreSQL with point-in-time recovery and encrypted daily backups; choose retention and recovery objectives with the business.
- Run restore drills, not just backup jobs. Document RPO/RTO and operational ownership.
- Apply forward-only migrations through deployment automation, with rollback/compatibility strategy for schema changes.
- Make background jobs idempotent; keep retry/dead-letter visibility and reprocessing controls.
- Monitor application health, database saturation, job failures, storage growth and public-order errors. Alert on backup failure and abnormal payment/invoice posting failures.

## 11. Deployment layout

```mermaid
flowchart TB
  Browser[Staff browser / public browser] --> CDN[CDN + TLS]
  CDN --> Web[Static web application]
  CDN --> LB[HTTPS load balancer]
  LB --> API1[DINEX API instance]
  LB --> API2[DINEX API instance]
  API1 --> Pool[Connection pool]
  API2 --> Pool
  Pool --> PG[(Managed PostgreSQL, private network)]
  API1 --> Obj[Private object storage]
  API2 --> Obj
  Worker[Background worker] --> PG
  Worker --> Obj
  API1 --> Obs[Logs, metrics, error tracking]
  Worker --> Obs
```

Use separate development, staging and production environments with separate credentials/data. CI should lint/type-check, run unit/integration/financial integrity tests, scan dependencies, build immutable artifacts and run migration checks. Promote the same artifact to production after staging. The production release must include backup restore and access-control verification.

## 12. Non-functional targets to confirm

| Concern | Initial target |
|---|---|
| Usability | Common order and payment entry flows complete quickly on phone and desktop |
| Availability | Set an agreed target; begin with managed database and health monitoring |
| Performance | Typical operational list/API response p95 under 500 ms at expected load, excluding exports |
| Integrity | ACID financial posting, unique invoice numbers, no over-allocation, immutable finalized invoices |
| Recovery | Set business-approved RPO/RTO; verify with recurring restore drills |
| Scale | Support additional kitchens, staff, customers and order volume through location/business indexes and stateless API replicas |
| Accessibility | Keyboard-operable forms, readable contrast, labels and errors announced to assistive technology |
| Export | CSV/XLSX-compatible data extracts with date/location scope; PDF invoice and statement output |

Targets are proposals until traffic, operating hours and recovery expectations are confirmed.

## 13. Architecture decision records

### ADR-001: Modular monolith first

**Decision:** One API/database deployment, organized around bounded business modules.  
**Reason:** The team and workflows need reliable transactions across billing and ledgers; microservices would add distributed failure modes and operating cost before scale is demonstrated.  
**Revisit when:** A module has independent scaling, ownership or availability needs supported by production evidence.

### ADR-002: PostgreSQL as source of truth

**Decision:** Relational model with constraints and ACID transactions.  
**Reason:** The core domain has strong relationships, financial allocations and immutable business history.

### ADR-003: Order, invoice and payment are distinct

**Decision:** Separate entities, state machines and APIs.  
**Reason:** Completed orders can remain unpaid; invoices consolidate service; payments can be partial, shared across invoices or unapplied.

### ADR-004: Location is not a tenant

**Decision:** Locations belong to one business. Tenant/business scoping is retained in record shape for future growth, but current kitchens do not create isolated tenants.  
**Reason:** Two cooking centres share the operating business and need consolidated reports.

### ADR-005: Basic stock ledger before recipes

**Decision:** Purchases, stock-in, adjustments and location balances only.  
**Reason:** The requested inventory is basic; ingredient consumption/recipe costing remains future work.

### ADR-006: Public ordering begins approval-gated

**Decision:** Public submissions are pending until staff confirmation.  
**Reason:** Pricing, availability and fulfillment rules are not fully confirmed. Make the policy configurable after validation.

## 14. Requirement-to-module traceability

| Requirement | Owning modules / capability |
|---|---|
| FR-001 Hospitals | Customer, Organisation, Reporting |
| FR-002 Individual customers | Customer, Orders, Billing |
| FR-003 Meal slots | Menu / reference data |
| FR-004 Hospital orders | Orders, Kitchen assignment |
| FR-005 Individual orders | Orders, Customer |
| FR-006 Lifecycle | Orders, state transition service |
| FR-007 Quantity revisions | Orders, Audit |
| FR-008 Billing | Billing, reporting |
| FR-009 Printing | Billing, file/PDF worker |
| FR-010 Discounts | Billing, permission policy |
| FR-011 GST/tax | Billing, configurable tax policy; accountant approval required |
| FR-012–014 Payments and customer ledger | Payments & Ledger |
| FR-015–017 Suppliers/purchases/payables | Procurement, Payments & Ledger |
| FR-018 Expenses | Expenses, Organisation |
| FR-019–021 Menus/public orders | Menu, Orders, Public API |
| FR-022 Inventory | Inventory, Procurement |
| FR-023 Users/permissions | Identity & Access, Audit |
| FR-024 Dashboard/reports | Reporting projections |
| FR-025 Cooking centres | Organisation, Orders, Procurement, Inventory |

## 15. Delivery sequence

1. Production foundation: identity, business/locations, permissions, audit, PostgreSQL, migrations and deployment.
2. Customer/supplier foundations, configurable meal slots and effective-dated rates.
3. Orders, revisions, kitchen assignment and fulfillment state transitions.
4. Invoice generation/finalization, line snapshots, tax configuration and printable output.
5. Payments, allocations, customer/supplier ledgers and statements.
6. Purchases, expenses and cash tracking.
7. Scheduled menus, public menu, approval-gated online orders.
8. Basic inventory and operational/financial reports.

For each stage, define acceptance criteria and test the core financial invariants: partial and multi-invoice allocations, credit purchases, historical price stability and reversals. Confirm outstanding business decisions before enabling the related production behavior: billable quantity, hospital rates/billing periods, GST treatment, individual monthly arrangements, consolidated billing meaning, stock sharing, online-order approval and payment allocation practice.
