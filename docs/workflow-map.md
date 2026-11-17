# DINEX Workflow Map

This map covers DINEX hospital meal operations, staff-entered individual mess orders and normalized intake from an external ordering provider. Cloud/online customer accounts, carts, checkout and customer-facing history remain with the provider. Both individual order channels feed the same internal order, kitchen, billing and reporting flows. Operational status and payment status remain separate. Decisions such as hospital billable quantity and discrepancy approval must be configured from the institutional agreement.

**Implementation status:** the diagrams describe target flows beyond the explicitly implemented parts. The `/hospitals` screen uses the existing PostgreSQL APIs for hospital CRUD/status and daily orders across all five meal slots. Requested, confirmed and fulfilled quantities are stored separately; corrections, confirmations, fulfillment and cancellation have actor/reason/timestamp history. Confirmed orders may be cancelled before fulfillment if they have not been invoiced. The `/billing` hospital panel accepts confirmed or fulfilled orders but requires staff to enter each billed quantity, rate and tax rate; it supports partial receipts and reversals. Kitchen assignment, preparation, dispatch, delivery acceptance, agreements/rates, recurring hospital orders, post-fulfillment correction, invoice corrections and hospital reports remain unimplemented. The additive fulfillment schema was applied to this machine's confirmed local `dinex` database in a targeted transaction; no production data or business rows were modified. Weekly menu APIs and staff screens support recurring weekday schedules, publication and public reads; the client’s actual weekly menu is still pending. Supplier/purchase APIs persist records and the `/purchases` screen is integrated. Expense APIs persist entries and reversals but there is no dedicated Expenses screen. The `/cashbook` screen reads the combined PostgreSQL payment/expense/manual-inflow ledger and supports manual inflow reversals. The individual order and financial API lifecycle is PostgreSQL-backed; provider connectivity still requires a selected provider contract and credentials. See [backend audit](backend-audit.md) for the verified boundary.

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
