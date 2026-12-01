# DINEX Workflow Map

This map covers DINEX hospital meal operations, staff-entered individual mess orders and normalized intake from an external ordering provider. Cloud/online customer accounts, carts, checkout and customer-facing history remain with the provider. Both individual order channels feed the same internal order, kitchen, billing and reporting flows. Operational status and payment status remain separate. Decisions such as hospital billable quantity and discrepancy approval must be configured from the institutional agreement.

## Cross-module handoff map

The modules share PostgreSQL records through explicit relationships and API operations; a screen should not own a second copy of another module's balance or lifecycle. This diagram explains the intended ownership and handoffs, but an arrow alone does not prove that every UI path is fully integrated. The implementation-status notes below are authoritative; dashed arrows mark supporting/read paths or deferred work.

```mermaid
flowchart LR
  Auth[Staff users and permissions] -. authorizes .-> Ops
  Dishes[Dish catalogue] --> Menu[Weekly menu]
  Menu --> Public[Public menu]
  Menu -. canonical dish choices .-> Mess[Individual mess orders]
  Menu -. dish choices .-> Hosp[Hospital orders]
  Menu -. dish choices .-> Cater[Catering bookings and quotes]
  HospOrg[Hospitals] --> Hosp
  Hosp --> HospKitchen[Hospital kitchen assignment and fulfillment]
  HospKitchen --> HospBill[Hospital invoice: manual quantities, rates and tax]
  HospBill --> HospPay[Hospital receipts and allocations]
  Customer[Operational mess customer] --> Mess
  Provider[External ordering provider] -->|authenticated intake| Mess
  Mess --> MessKitchen[Centre-neutral individual kitchen queue]
  MessKitchen --> Review[Staff bill review]
  Review -->|owner-authorized issue| Invoice[Individual invoice]
  Invoice --> Pay[Individual payments and allocations]
  Invoice --> Udhaar[Udhaar read model]
  Pay --> Udhaar
  Catering[Catering booking] --> Quote[Versioned quote and accepted terms]
  Quote --> EventKitchen[Planned centre assignment and event fulfillment]
  EventKitchen --> EventInvoice[Catering invoice]
  EventInvoice --> EventPay[Collections, allocations, refunds and reversals]
  Supplier[Supplier] --> Purchase[Completed purchase]
  Purchase --> Payable[Supplier payable calculation]
  Payable --> SupplierPay[Supplier payment allocation]
  Expense[Expense posting and reversal] --> Cashbook
  HospPay --> Cashbook[Cashbook account movements]
  Pay --> Cashbook
  EventPay --> Cashbook
  SupplierPay --> Cashbook
  Cashbook --> Reports[Reports and reconciliation views]
  HospBill --> Reports
  Invoice --> Reports
  EventInvoice --> Reports
  Purchase --> Reports
  Profile[Business profile and settings] -. quote defaults and business details .-> Cater
  Reports -. read summaries .-> Dashboard[Dashboard]
  Inventory[Inventory: deferred] -. no automatic consumption link .-> HospKitchen
```

### Ownership and boundaries

- **Dishes and weekly menu** own canonical dish records and date/weekday publication. Public menu is a read-only published projection; public visitors cannot create orders or customer accounts.
- **Hospitals, individual mess, and catering** have separate order/booking records and separate billing workflows. Hospital invoices require staff-confirmed quantities, rates, and tax. Individual orders require an explicit bill review and owner-authorized invoice issue. Catering has its own quote, acceptance, fulfillment, and invoice records.
- **Invoices, payments, allocations, refunds, and reversals** remain separate records. An invoice is an amount owed; a payment records money received. Udhaar is a derived view over individual invoices and allocations, not a second ledger.
- **Purchases and expenses** post to their own source modules. Supplier payable is derived from purchases and supplier payment allocations. Persisted receipts, supplier payments, expense postings, transfers, and reversals contribute through source-linked Cashbook entries; they are not duplicated as manually re-entered cash movements.
- **Reports and dashboard** read from source module data and do not become owners of operational totals. Inventory consumption automation and centre routing for individual orders are not implemented.

**Implementation status:** diagrams below distinguish implemented flows from planned ones. `/hospitals` and `/canteen` use PostgreSQL for hospital CRUD/status, all five daily meal slots, requested/confirmed/fulfilled quantities, correction history, fulfillment records and daily overview. `/billing` requires manual billed quantities, rates and explicit tax amounts per invoice; partial receipts and reversals are distinct. `/cloud-kitchen` supports hospital centre assignment, preparation, dispatch and acceptance. Weekly menus, individual orders, Udhaar, supplier/purchase operations, expense posting/reversal and cashbook summaries use PostgreSQL-backed screens and APIs within their module limits. Event `/catering` supports expiring quote versions with accepted cancellation terms, manually entered GST treatment/amounts, owner-controlled service or cancellation invoices and due dates, collections/allocations/refunds/reversals/credit notes, and planned centre assignments. Catering report cards show current totals, not date-historical reconciliation. Inventory is deferred; automatic tax classification/rates, provider-specific live connectivity, hospital agreements/rates, per-centre catering progress, comprehensive historical reports and bank reconciliation remain incomplete. See [module status](modules/README.md) and the [backend audit snapshot](backend-audit.md) for historical findings.

## Event catering booking

```mermaid
flowchart LR
  A[Staff records party, contact, event date, one or more slots and guest count] --> B[Requested booking and venue saved to PostgreSQL]
  B --> C[Versioned expiring quote: dish/custom line, quantity, rate, manually confirmed GST treatment and amount, cancellation terms]
  C --> D{Client decision recorded by staff}
  D -->|Accepted| E[Accepted commercial terms and kitchen plan per quote line]
  D -->|Rejected or withdrawn| C
  E --> F{Cancelled before invoice/kitchen progress?}
  F -->|Yes| X[Audit cancellation and retain agreed charge]
  X --> Y{Agreed fee greater than zero?}
  Y -->|Yes| Z[Owner confirms tax treatment, supply date and due date; cancellation invoice issued]
  Y -->|No| H[No cancellation invoice]
  F -->|No| G[Centre assignment and aggregate kitchen progress with audit]
  G --> H[Owner-authorized service invoice action]
  H --> I[Manually confirm every billed quantity, rate and tax amount]
  I --> J[Invoice: amount owed]
  J --> K[Separately posted collection]
  K --> L[Advance or explicit invoice allocation]
  L --> M[Outstanding derived from invoices, allocations, credits and refunds]
  M --> N[Owner refund, credit note or payment reversal with audit]
```

Event catering remains independent of hospital meal-slot service orders. DINEX validates manually entered tax math and state-based components but does not decide whether a supply is taxable or which rate/SAC applies. Refunds are posted separately against an advance or a payment allocation; no refund is inferred from cancellation. Centre assignments record planned distribution only; preparation, dispatch and acceptance remain quote-line totals. GST rates, supply classification and MSME acceptance facts must be confirmed with the business accountant.

## Hospital catering: meal request to payment

```mermaid
flowchart TD
  A[Active customer and service agreement] --> B[Create daily service orders]
  B --> B1[One order per meal slot]
  B1 --> C[Enter requested quantities and menu]
  C --> D[Confirm quantities]
  D --> E{Quantity changed?}
  E -->|Yes| F[Record revision, reason, actor and time]
  E -->|No| G[Keep confirmed quantity]
  F --> H[Assign quantity to one or more kitchens]
  G --> H
  H --> I[Kitchen prepares and records actual quantity]
  I --> J[Dispatch and record dispatched quantity]
  J --> K[Deliver and record accepted quantity]
  K --> L{Discrepancy?}
  L -->|Yes| M[Record shortage / rejection and reason]
  M --> N[Apply agreement approval rule]
  L -->|No| O[Mark service line complete]
  N --> O
  O --> P[Billing run selects eligible lines for customer and period]
  P --> Q{Exceptions or missing quantities?}
  Q -->|Yes| R[Resolve or exclude with reason]
  R --> P
  Q -->|No| S[Preview rates, discounts, tax and billable quantity]
  S --> T[Authorized user finalizes invoice]
  T --> U[Save immutable invoice and ledger entry]
  U --> V[Record payment]
  V --> W[Allocate amount to one or more invoices]
  W --> X{Unallocated advance remains?}
  X -->|Yes| Y[Keep customer credit for later allocation]
  X -->|No| Z[Update derived outstanding balance]
  Y --> Z
```

**Service-order states:** Draft → Submitted → Confirmed → In preparation → Dispatched → Delivered/Accepted → Completed. Rejected and Cancelled are explicit terminal states. Each order is for one service date and meal slot; a daily batch may group the five slot orders for staff convenience.

**Quantity milestones:** requested → confirmed → prepared → dispatched → accepted. Each is retained independently. The agreement selects which milestone is billable. A post-preparation quantity change or delivery discrepancy requires a recorded reason and the configured approval; it never silently overwrites prior quantities.

## Individual mess orders: staff and provider channels

```mermaid
flowchart TD
  S[Staff selects operational customer, meal date and slot] --> N[Normalize individual order command]
  S2[Provider webhook with external order reference] --> V[Verify provider credentials and deduplicate]
  V --> N
  N --> C[Validate customer, menu/custom lines, quantities and rate snapshots]
  C --> D[Persist one canonical order with source]
  D --> E[Shared internal order queue]
  E --> F[Kitchen preparation and fulfillment]
  F --> G{Owner explicitly issues invoice?}
  G -->|Yes| I[Issue invoice for amount owed]
  G -->|No| H[Leave order uninvoiced]
  I --> J[Report orders and invoices separately]
  H --> J
  D --> R[Provider source/reference retained for reconciliation]
  I --> P[Post payment and allocate to one or more invoices]
  P --> Q[Derive invoice outstanding from allocations]
```

Provider accounts, cart, checkout and customer history remain external. Duplicate webhook retries return the existing canonical order; they do not create another kitchen ticket or invoice. Order, invoice and payment states remain independent. Payment reversals and invoice credit notes append actor/reason records. Provider settlement remains separate until its contract is confirmed. Kitchen centre assignment/routing is deferred; the current queue does not imply which of the two centres owns an order. Hospital orders continue through their independent hospital workflow.

For staff-entered mess sales, the linked operational flow is **Customer → Order → Review bill → Issue invoice → Record payment/allocate → Customer balance**. Customer phone numbers are normalized and unique in PostgreSQL. Staff can select an existing customer using name suggestions (from two characters) or phone suggestions (from five digits); the order stores the customer relationship and line snapshots. The bill review is an in-screen draft only. An owner-authorized staff action separately issues the invoice, which records the amount owed; payment is never implied by order completion or invoice issuance. Udhaar and invoice search use the same customer identity and derive balances from persisted allocations, reversals and credit notes.

## Supplier purchase and stock

```mermaid
flowchart TD
  A[Supplier purchase recorded] --> B[Record ordered items, units, rates and receiving kitchen]
  B --> C[Receive goods and count actual accepted quantity]
  C --> D{Quantity / quality discrepancy?}
  D -->|Yes| E[Record shortage, return or rejection]
  D -->|No| F[Post goods receipt]
  E --> F
  F --> G[Create stock-in movement using unit conversion snapshot]
  G --> H[Create supplier payable for unpaid amount]
  H --> I[Record supplier payment]
  I --> J[Allocate payment to purchase / payable]
  G --> K{Transfer, adjust or waste stock?}
  K -->|Transfer| L[Record issue and receipt movements between locations]
  K -->|Count correction| M[Approved stock adjustment movement]
  K -->|Wastage| N[Wastage movement with reason]
  K -->|No| O[Rebuildable stock balance projection]
  L --> O
  M --> O
  N --> O
```

Stock balances are derived from the immutable movement journal. Purchase order quantities do not increase stock; posted receipts do. Transfers affect both source and destination location balances. Every movement stores its original unit/quantity and the conversion used to calculate the base-unit quantity.

## Cross-cutting controls

- **Authorization:** The server checks permissions for quantity confirmation, kitchen actions, invoice finalization, payment allocation, refunds, receiving and stock adjustment.
- **Audit:** Important mutations record actor, timestamp, reason and source entity.
- **Financial corrections:** Finalized invoices and payments are not silently edited; corrections use credit notes, reversals or refunds linked to the original.
- **Transaction boundaries:** Invoice finalization, payment allocation, receipt posting and stock movements commit atomically in the production API.
- **Reporting:** Consolidated reports may span customers. An invoice remains tied to one bill-to customer unless a legal payer relationship is explicitly configured.

See [architecture.md](architecture.md) for the domain model, APIs, data invariants and unresolved business decisions.
