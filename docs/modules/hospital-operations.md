# Hospital Operations

## Purpose and scope

Manage hospital records and one hospital service order for each hospital, service date and meal slot. The `/hospitals` screen now reads and writes PostgreSQL through the hospital Route Handlers; it does not use browser-local state for hospital operations.

The five supported slots are Tea, Breakfast, Lunch, Evening Tea and Dinner. Orders retain requested, confirmed and fulfilled quantities independently. Corrections and lifecycle changes are recorded with an actor, timestamp, reason and before/after values. Hospital orders remain separate from individual mess orders and their billing lifecycle.

## Screens and user journey

- Search, page through, create and edit hospital records.
- Include inactive records when the user has hospital update permission. Deactivate and reactivate records without deleting their history.
- Choose a hospital and service date to see its five meal slots. Record at most one order per slot/date; lines may refer to a catalogue dish or use a custom description.
- Edit requested lines while an order is a draft, then confirm a manually entered quantity for every current line.
- Correct requested and confirmed quantities on a confirmed, uninvoiced order with a reason. The corrected values are retained separately and an audit event is appended.
- Record a fulfilled quantity for every confirmed line to move the order to fulfilled. Fulfilled values do not replace requested or confirmed values.
- Cancel draft or confirmed orders with a reason, provided fulfillment has not been recorded and the order has not been invoiced.
- Expand order history to see who changed the order, when, why and the recorded before/after values.
- Open `/billing` to issue a hospital invoice from eligible confirmed or fulfilled orders. Billing still requires staff to enter each billed quantity, rate and tax rate explicitly.

## APIs and permissions

- `GET/POST /api/hospitals`: `hospitals.view` / `hospitals.create`; search and bounded pagination. Inactive records require `hospitals.update` to list.
- `GET/PATCH/DELETE /api/hospitals/:id`: `hospitals.view`, `hospitals.update`, `hospitals.delete`. Delete is a soft deactivation; `PATCH active=true` reactivates.
- `GET/POST /api/hospital-orders`: hospital or catering view for reads; `catering.create` for writes. Filters include hospital, date and status, including `eligible` (confirmed or fulfilled).
- `GET/PATCH /api/hospital-orders/:id`: hospital or catering view; `catering.update` for draft edits. Detail includes audit history.
- `POST /api/hospital-orders/:id/confirm`: `catering.update`; confirms every current line in one transaction.
- `PATCH /api/hospital-orders/:id/quantities`: `catering.update`; corrects requested and confirmed counts on a confirmed order before it is invoiced or fulfilled.
- `POST /api/hospital-orders/:id/fulfill`: `catering.update`; records a fulfilled quantity for every line and appends a fulfillment event.
- `POST /api/hospital-orders/:id/cancel`: `catering.cancel`; cancels draft/confirmed orders only before fulfillment or invoicing.
- Hospital invoices, payments, reversals and CSV exports are documented in [Hospital Billing](hospital-billing.md).

All mutation permissions are checked by the API. Super Admin follows the server-side unrestricted access policy; other users need explicit grants.

## Database and integrity

- `dinex_hospitals` stores contact/location details and active state. Active names are unique.
- `dinex_hospital_service_orders` has a unique `(hospital_id, service_date, meal_slot)` key and tracks draft, confirmed, fulfilled or cancelled status with actor/timestamp fields for confirmation and fulfillment.
- `dinex_hospital_service_order_lines` stores dish/name snapshots and separate requested, nullable confirmed and nullable fulfilled counts.
- `dinex_hospital_order_events` stores actor, event type, reason, timestamp and before/after detail.

Order updates, confirmation, corrections, fulfillment and cancellation use transactions and lock the order/lines before changing lifecycle state. A billed source order cannot be quantity-corrected or cancelled; issued invoice lines remain manual snapshots. Orders are not automatically invoiced on confirmation or fulfillment.

## Dependencies and remaining limitations

Orders can reference active catalogue dishes when the operator has menu access; custom dish descriptions remain supported. Billing accepts confirmed and fulfilled orders but does not infer billed quantities, rates or tax.

The `fulfilled` state records a manually entered completion quantity. It does not represent kitchen assignment, preparation, dispatch, delivery acceptance evidence or centre routing. Those workflows remain out of scope. Post-fulfillment corrections/cancellations, recurring hospital orders, service agreements/rate schedules and post-issue invoice correction are not implemented. The additive fulfillment DDL was applied to this machine's confirmed local `dinex` development database in a transaction; no production database was contacted and no business rows were changed. The full schema runner was not invoked because it also contains unrelated permission and legacy payment migration steps.

## Verification

Isolated PostgreSQL integration coverage checks the fulfilled quantity/status constraints and repeatable schema application. Isolated HTTP workflow tests cover CRUD/status permissions, all five daily slots, quantity correction history, confirmation, fulfillment, cancellation and manual invoice eligibility.
