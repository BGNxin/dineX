# Procurement, Supplier Udhaar and Expenses

## Purpose and scope

Persist supplier accounts, actual recorded purchases, payments allocated to supplier purchases, supplier outstanding balances and manual expenses. This supplier payable ledger is distinct from individual customer receivables and the existing browser-local Udhaar/cashbook screens.

## API and permissions

- `GET/POST /api/suppliers`: `suppliers.view` / `suppliers.create`.
- `PATCH/DELETE /api/suppliers/:id`: `suppliers.update` / `suppliers.delete`; DELETE is soft deactivation.
- `GET/POST /api/purchases`: `purchases.view` / `purchases.create`; purchases have bounded pagination and supplier/date filters. Creation is idempotent and snapshots line descriptions, quantities, units and rates.
- `POST /api/purchases/:id/reversal`: `purchases.update`; append-only reversal requires a reason and is blocked while active payments remain allocated.
- `GET/POST /api/supplier-payments`: `purchases.view` / `payments.record`; a payment must be fully allocated across one or more purchases from the same supplier and may not exceed their outstanding balances.
- `POST /api/supplier-payments/:id/reversal`: `payments.reverse`; records an append-only actor/reason reversal.
- `GET/POST /api/expenses`: `cashbook.view` / `cashbook.create`; filters by date and category, uses idempotency keys.
- `POST /api/expenses/:id/reversal`: `cashbook.update`; appends a reasoned reversal without deleting the original expense.

## Persistence and financial rules

Purchases are records of goods/services already bought, not purchase orders or goods receipts. Recording one creates the supplier amount owed. Lines preserve the entered unit and rate; totals are computed server-side with paise rounding. Supplier payments and allocations are separate from purchases. Outstanding is computed from posted purchase totals less allocations from non-reversed payments. Reversals preserve all source rows.

Expenses are separate outgoing cashbook records. They do not include sales receipts, supplier payments, cash balance reconciliation or petty-cash controls. Idempotency keys prevent a retry from creating a second financial record.

## Persistence and limitations

The schema and APIs are implemented, and the latest `db/schema.sql` has been applied to the configured local `dinex` database. Isolated PostgreSQL tests and the HTTP operations harness cover supplier creation/ledger reads, purchase posting, explicit payment allocation, over-allocation rejection, idempotency, reversals and expense corrections. Existing Suppliers, Purchases, Udhaar, Payments and Cashbook UI still uses browser `localStorage` and is not wired to these APIs. Existing browser records remain untouched.

There is no inventory receipt/stock movement integration, purchase order workflow, unit conversion, supplier statement export, tax treatment, supplier credit terms, advances/unallocated supplier credit or bank reconciliation. No supplier payment allocation policy beyond explicit full allocation at posting is inferred.

## Pending client decisions

Whether purchase entry means goods ordered or received; supplier credit terms and due dates; whether advances/unallocated payments are allowed; tax/discount treatment; which expense categories and approval thresholds are needed; and whether any purchase line should increase inventory.
