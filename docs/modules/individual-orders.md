# Individual Mess Orders

## Purpose and users

Record one-time individual mess orders while keeping online customer accounts and checkout with the external ordering provider. Staff-entered orders and provider-originated orders must share one normalized internal order, kitchen, billing and reporting flow. Staff create orders; kitchen staff process them; authorized billing staff invoice them; managers review reports.

## Screens and journeys

- `/orders`: create a staff order by selecting an operational customer (or adding the minimum customer details needed), service date, one of Tea/Breakfast/Lunch/Evening Tea/Dinner, and dish/custom-dish lines with positive quantities and entered rates. Customer suggestions search PostgreSQL by name after two characters and by phone after five digits. Review the total and save.
- `/orders`: view staff and provider orders together; source is explicit and filterable. Hospital invoices remain in the existing hospital billing workflow and are not recast as individual orders.
- `/cloud-kitchen`: process the shared individual-order queue regardless of source. Status actions apply to the same persisted order.
- `/billing`: review eligible individual orders and explicitly issue invoices. Payment posting and invoice balances are separate from the existing hospital billing behavior.

## Data, fields and states

An individual order has customer reference/display snapshot, service date, meal slot, source (`staff` or `provider`), optional provider order/customer references, status, totals and timestamps. Lines retain catalogue dish reference when selected, description snapshot for custom dishes, positive quantity and unit-rate snapshot. Changing a catalogue price must not rewrite saved lines. Custom dishes do not silently mutate the catalogue.

Provider duplicate delivery must be idempotent on provider + provider order reference. Staff and provider intake normalize into the same domain command and persistence model; only channel-specific identity/mapping/authorization differs. A channel badge is metadata, not a second lifecycle.

The order lifecycle is New → Accepted → Preparing → Ready → Dispatched → Delivered. Rejected and Cancelled are separate terminal outcomes. Authorized users may correct an order before preparation and invoicing; correction/cancellation records a required reason, actor and before/after data. Once preparation has begun, ordinary correction/cancellation is blocked pending an owner-approved exception policy. Order status never means invoiced or paid. Hospital order records remain separate and unchanged.

Invoice state is independent (`issued`) and an invoice records the amount owed. Only the Super Admin owner can issue invoices directly or delegate `billing.create`; acceptance, preparation or delivery never creates an invoice automatically. An order must be Accepted, active, have valid saved lines and not already have an invoice. Payment state is independent: immutable posted payments may be partially allocated to one or more issued invoices, and invoice balances are derived from active allocations and credit notes. A payment may also remain partly or fully unallocated as an advance tied to one customer. Later allocations are explicit, idempotent, audited allocation batches; they cannot exceed the payment's unallocated balance or an invoice's outstanding balance. A payment associated with one customer cannot be allocated to another customer's invoice; fully allocated payments may still cover invoices for multiple customers when posted together. Payment reversals and invoice credit notes append actor/reason records; they do not edit finalized amounts. Credit notes cannot exceed the outstanding invoice balance; receipts must be reversed before correcting an invoice that has collected more than the amount being credited.

## Validation and permissions

- Staff creation requires a valid authenticated staff session with `orders.create`; server checks the permission. Kitchen status updates require `orders.update` and enforce allowed transitions server-side.
- Require a customer identity (existing operational customer or valid name; phone is optional unless the client confirms otherwise), valid calendar date, supported meal slot, at least one line, positive finite quantity/rate, bounded strings/line count, and a safe computed total.
- Custom line name and rate are snapshots; no arbitrary client-supplied total is trusted. Server computes line and order totals from validated line inputs.
- Provider intake uses a server-side secret bound to a configured provider name; never trust provider identity from the request body. Enforce the body limit while streaming, validate the normalized payload, and return an existing order for duplicate deliveries, including concurrent retries.
- Do not allow staff forms or API payloads to mark an order as provider-originated.

## Dependencies and persistence

Depends on staff sessions and grants, canonical dish/menu data, minimal operational customer lookup, shared kitchen queue, billing and reports. Individual orders use PostgreSQL tables and are not written into browser storage. Legacy fixture rows from the former UI store were not migrated; the orders and kitchen screens no longer display them. Hospital billing is a separate PostgreSQL-backed workflow described in [hospital-billing.md](hospital-billing.md); hospital operations are described in [hospital-operations.md](hospital-operations.md). No provider account, customer login or general CRM is introduced.

## Print/export

Order detail should be printable with source, customer display, service date/slot, line quantities/rates and totals. No export format is currently promised.

## Backend integration contract

- `GET /api/orders`: authenticated paginated order list with source/date/slot/status filters.
- `POST /api/orders`: authenticated staff order creation; server derives actor/source and calculates totals.
- `PATCH /api/orders/:id`: authorized correction before preparation and invoicing, with reason and before/after audit event.
- `PATCH /api/orders/:id/status`: authorized lifecycle transition; cancellation requires `orders.cancel`, a reason and append-only event.
- `GET/POST /api/customers`: minimal staff operational customer lookup/creation. Phone numbers are normalized to a unique database identity; a number already in use cannot be confirmed as a separate record. Similar names prompt staff to select the existing customer or explicitly confirm a separate person. Records are never merged automatically; this is not a public endpoint.
- `POST /api/integrations/orders`: provider-authenticated, idempotent intake; provider identity comes from server configuration, not the payload.
- `POST /api/orders/:id/invoice`: explicit owner-authorized invoice issuance, never triggered by an order status transition.
- `POST /api/payments`: post a payment with optional partial allocations or as a customer advance; enforce idempotency and available balances transactionally.
- `POST /api/payments/:id/allocations`: explicitly allocate an existing payment advance to issued invoices; allocation batches are idempotent and append-only.
- `POST /api/payments/:id/reversal` and `POST /api/invoices/:id/credit-notes`: append financial correction records with reason and actor.
- Reports consume canonical order, invoice, payment and allocation records. Provider settlement remains external until its contract is agreed.

## Mock behavior and limitations

This module uses PostgreSQL-backed Route Handlers. The idempotent schema migration backfills legacy individual invoice `amount_paid` values to payment/allocation records; legacy columns remain for compatibility but are no longer read as balances. Customer advances and later allocations are supported by the individual-order API; supplier advances remain unsupported. Provider intake remains a normalized contract until provider mapping/signature and settlement behavior are agreed; no live provider integration is claimed. The shared kitchen queue has no centre assignment or split routing; both are deferred. Printing/export is not implemented.

## Decisions pending confirmation

- Which external ordering provider and its webhook authentication, payload, retry, cancellation, refund and payment-settlement contracts.
- Whether contact phone is required, and whether a provider customer reference may map to an existing operational customer.
- Whether a staff-entered order is immediately accepted or awaits confirmation (initial behavior: accepted upon successful save).
- The authoritative rate source, applicable taxes/discount rules, and the point when a bill may be finalized. Saved line rates are snapshots; legal GST behavior is not inferred here.
- Whether provider-originated orders can be edited or cancelled in DINEX after intake.
