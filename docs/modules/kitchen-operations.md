# Kitchen Operations

## Purpose and scope

`/cloud-kitchen` combines the existing centre-neutral individual mess queue with a PostgreSQL-backed hospital kitchen board. Hospital meal orders may be split by confirmed line quantity across configured cooking centres. This does not introduce centre assignment or routing for individual mess orders. Inventory/stock consumption is deferred.

## Screens and workflow

- View hospital orders by service date and confirmed/fulfilled state, with paginated results.
- Create, rename, deactivate or reactivate cooking centres. A centre with confirmed in-progress assignments cannot be deactivated.
- Assign every confirmed line to one or more active centres. For each line, assigned quantities must exactly total the confirmed quantity.
- Record prepared quantity, then dispatched quantity, then accepted quantity for each centre allocation. Each stage is bounded by the preceding stage and requires a reason.
- The hospital order becomes fulfilled after each line's allocations have complete acceptance records. Its fulfilled quantity is derived from accepted quantities. Unassigned orders retain the existing manual fulfillment path.
- A confirmed order can be cancelled before kitchen work starts; active assignments are deactivated and cancellation is audited. Cancellation is rejected once any preparation, dispatch or acceptance quantity has been recorded.
- Review the order's kitchen audit history with actor, time, centre, action and reason.
- Hospital invoice eligibility is unchanged. Staff manually enter billed quantities, rates and tax; kitchen acceptance does not issue an invoice or determine billable policy.

## APIs and permissions

- `GET /api/kitchen/centres`: `kitchen.view`; lists centres and in-progress assignment counts.
- `POST /api/kitchen/centres`: `kitchen.update`; adds a centre and audit event.
- `PATCH /api/kitchen/centres/:id`: `kitchen.update`; edits name or active status and audits the change.
- `GET /api/kitchen/hospital-orders`: `kitchen.view`; date/status filters and bounded pagination; includes lines, active allocations and audit history.
- `PUT /api/kitchen/hospital-orders/:id/assignments`: `kitchen.update`; transactionally replaces the assignment set for every confirmed line. Identical retries are safe. Changes are blocked after preparation starts.
- `PATCH /api/kitchen/allocations/:id`: `kitchen.update`; records prepared, dispatched or accepted quantity and reason.
- `POST /api/hospital-orders/:id/fulfill`: existing `catering.update` path for orders without active kitchen allocations; it rejects orders that must be completed through kitchen acceptance.

All write routes check same-origin requests, authenticated user grants, bounded JSON bodies and domain validation on the server. Assignment, stage changes and audit entries share database transactions and lock the order/line/allocation rows. Database checks also enforce quantity ordering. Super Admin access follows the shared permission policy; other users need explicit grants.

## Database

- `dinex_kitchen_centres` and `dinex_kitchen_centre_events` store centre configuration and its audit history.
- `dinex_hospital_kitchen_allocations` stores per-line/per-centre assigned, prepared, dispatched and accepted quantities. An active partial unique index prevents duplicate active assignments for a line/centre.
- `dinex_hospital_kitchen_events` stores actor, action, reason and change details.
- Allocations reference the existing hospital order lines. Kitchen fulfillment updates the existing fulfilled quantity and hospital order event history; it does not create a second hospital order or invoice model.

The additive migrations are `db/migrations/20261125_hospital_kitchen_operations.sql` and `db/migrations/20261125_hospital_kitchen_cancellation.sql`; fresh schemas include the same structures and action constraint in `db/schema.sql`. There is no global migration-version ledger. The migrations were applied to the verified local development database only after creating backups; no production data or business rows were changed.

## Dependencies and limitations

Kitchen Operations depends on confirmed hospital order quantities, active centre configuration and `kitchen.view` / `kitchen.update` permissions. The individual mess queue remains shared and centre-neutral. The workflow records quantities and audit history but does not represent food-safety checks, recipes, stock consumption, route planning, delivery evidence or inventory. It does not define the billable quantity basis or infer cancellation/refusal charges. Inventory remains deferred by product decision; expense outflows continue to be counted in Cashbook.

## Verification

The isolated PostgreSQL integration suite checks repeatable schema creation and quantity constraints. The isolated HTTP workflow covers permission denial, centre creation and uniqueness, invalid and valid splits, idempotent assignment retries, stage ordering and limits, assignment locks after preparation, legacy fulfillment rejection, accepted-quantity fulfillment, history and centre deactivation. UI behavior is implemented in `components/hospital-kitchen-board.tsx` on `/cloud-kitchen`; API E2E does not simulate browser clicks.
