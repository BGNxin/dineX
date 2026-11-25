# Canteen and daily catering overview

## Purpose and screens

`/canteen` is a read-only daily overview for staff. It shows the published canonical menu for the user's local date and aggregates hospital order quantities by the five meal slots. The existing design uses the current meal cards and two summary panels; this page does not introduce patient diet records, new billing rules or a second order workflow.

The screen links to `/menu` for weekday menu editing, `/hospitals` for hospital orders, `/orders` for staff-entered individual mess orders and `/billing` through the existing hospital billing panel. It does not create or change records itself.

## Data and APIs

- `GET /api/menu/public?date=YYYY-MM-DD` supplies the published dish names and meal slots from PostgreSQL.
- `GET /api/hospital-orders?serviceDate=YYYY-MM-DD&offset=...` supplies hospital orders and line requested/confirmed/fulfilled quantities. The page follows bounded pagination to avoid silently truncating the daily summary.
- Orders are excluded from active totals when cancelled. Requested, confirmed and fulfilled quantities remain separate; the page does not infer billable counts.
- Menu reads remain public. Hospital order reads require an authenticated user with `hospitals.view` or `catering.view`; the shell and API enforce access.

## Limitations

This is an operational summary, not a kitchen production board. It has no patient/diet assignments, centre routing, preparation or dispatch events, delivery acceptance, alerts or report exports. Hospital order creation and quantity corrections remain in `/hospitals`; billing remains in `/billing` with manual quantities, rates and tax. Online ordering stays with the external provider.

The screen has loading, retry and no-data states. It does not use `localStorage` for menu or hospital service data. The isolated API suite checks the route and the underlying permission-controlled order/menu endpoints; there is no browser-level test for the visual summary.
