# Hospital Billing

## Purpose

Issue one hospital invoice for selected confirmed meal-order lines across a date period. Each line snapshots the billed quantity and rate entered by staff. Requested quantity, meal-confirmed quantity and dish reference rate are display context only and are never silently copied to an invoice.

## Workflow and API

- `GET /api/hospital-invoices`: list invoices and derived paid/balance amounts; requires `billing.view`.
- `POST /api/hospital-invoices`: issue invoice; requires owner-controlled `billing.create`, an idempotency key, hospital, period, explicit tax rate (including zero), and at least one line with order/line IDs, billed quantity and rate.
- Only confirmed service orders for the selected hospital and period are eligible. A service-order line can be invoiced once. A unique database constraint plus row locking protects concurrent issuance.
- `POST /api/hospital-payments`: record a receipt allocated across one or more invoices for one hospital; requires `payments.record`. The full posted receipt is allocated; partial payment of the invoice is supported by recording an amount smaller than the invoice balance.
- `POST /api/hospital-payments/:id/reversal`: append a reasoned payment reversal; requires `payments.reverse`. Balances exclude reversed receipts.
- `GET /api/export/hospital_invoices` and `/api/export/hospital_payments`: permission-checked CSV exports.

## Persistence

`dinex_hospital_invoices` stores the amount owed and period. `dinex_hospital_invoice_lines` snapshots confirmed billed quantity, staff-entered unit rate, service date and meal slot. `dinex_hospital_payments`, `dinex_hospital_payment_allocations` and `dinex_hospital_payment_reversals` keep money received separate from invoice issuance. Outstanding is derived from non-reversed allocations.

## UI and limitations

The `/billing` page combines the existing individual-order billing panel with a hospital billing panel. The panel selects confirmed API orders, requires quantity/rate entry per line, requires an explicit tax rate, creates the invoice, records partial receipts and allows permitted reversals. It shows saved balances and payment history. The old ad hoc browser-local bill creator was removed from the billing route; legacy demo reports elsewhere remain identified separately.

There is no configured hospital rate schedule, automatic invoice eligibility, GST rule, invoice void/credit-note workflow, or hospital order editing screen integrated with the API. Staff must decide which lines and values to bill. Rate and tax policy remain business/accountant decisions. Demo data is local-only and clearly named; do not treat it as client data.
