# Hospital Operations

## Purpose and scope

Persist hospital master records and one hospital service order per hospital, date and fixed meal slot. Each service order stores requested and confirmed meal quantities independently. Hospital meals remain separate from individual mess orders and from individual invoices.

This backend slice does not yet implement service agreements, hospital rate schedules, kitchen assignments, preparation, dispatch or delivery acceptance. Hospital billing is now separate and documented in [hospital billing](hospital-billing.md). Every invoice line requires an explicitly entered billable quantity and rate.

## API and permissions

- `GET/POST /api/hospitals`: `hospitals.view` / `hospitals.create`; supports bounded list search, create and active filtering.
- `PATCH/DELETE /api/hospitals/:id`: `hospitals.update` / `hospitals.delete`; delete is soft deactivation.
- `GET/POST /api/hospital-orders`: read requires `hospitals.view` or `catering.view`; create requires `catering.create`.
- `GET/PATCH /api/hospital-orders/:id`: read requires hospital/catering view; corrections require `catering.update` and a reason. Only drafts can be edited.
- `POST /api/hospital-orders/:id/confirm`: requires `catering.update`; records one confirmed count for every line and an audit event.
- `POST /api/hospital-orders/:id/cancel`: requires `catering.cancel`; currently only draft orders can be cancelled while post-confirmation cancellation policy is pending.
- Hospital invoice, receipt, reversal and CSV routes are documented in [hospital billing](hospital-billing.md).

## Data and lifecycle

`dinex_hospitals` stores a hospital name, contact, location and active state. `dinex_hospital_service_orders` has a unique `(hospital_id, service_date, meal_slot)` key. `dinex_hospital_service_order_lines` stores dish/name snapshots plus requested and nullable confirmed quantities. `dinex_hospital_order_events` records actor, action, reason and before/after detail for material changes.

The available meal slots are Tea, Breakfast, Lunch, Evening tea and Dinner. A confirmed quantity may be zero; it is not a financial quantity. No charge is calculated. Menu dish IDs are optional; custom descriptions remain supported.

## Persistence and limitations

The Route Handlers and schema are implemented and the current schema was applied to the local development database after a pre-migration backup. Isolated PostgreSQL and HTTP tests cover hospital records, per-slot orders, quantity confirmation, invoice line snapshots, partial payments, reversals and duplicate slot constraints. The new billing panel uses these endpoints; the broader Hospitals screen still uses browser `localStorage`. Existing browser hospital records were not imported or overwritten.

There is no recurring service agreement/order generator, per-hospital rate schedule, quantity revision after confirmation, post-confirmation cancellation flow or kitchen processing. Invoice creation accepts confirmed service orders only; staff enter billable quantities/rates explicitly. Tax rate must also be entered explicitly (including zero); tax law/policy is not inferred. No cooking-centre routing is introduced.

## Decisions still needed

- How over/under-delivery, refusal and cancellation affect charges.
- Hospital contract/rate schedules and any applicable tax policy.
- Whether confirmed orders may be revised/cancelled and who approves changes.
- Kitchen, dispatch and delivery acceptance workflow, including the two current cooking centres.
- Recurring order generation and its cutoff/holiday behavior.
