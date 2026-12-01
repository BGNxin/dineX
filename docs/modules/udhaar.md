# Customer Udhaar and Receivables

## Purpose and scope

Show customer credit created by issued individual-order invoices, collect partial or full payments, and provide an auditable customer transaction history. The ledger is a read model over the existing PostgreSQL mess-customer, invoice, payment-allocation, credit-note and reversal records. It does not create a second balance table or customer account system.

## Screens and workflow

- `/udhaar` lists outstanding issued invoices, customer contact details, invoice/service references, applied credits and the current unpaid invoice balance. Staff can filter by a PostgreSQL customer suggestion (name prefix or at least five phone digits) and separately search invoice/ledger text; summary, invoices and transaction history are scoped consistently to the selected customer.
- Staff with `payments.record` can record a cash, UPI, bank or other collection. A collection must be allocated to one or more invoices for the selected customer, and allocation totals must equal the receipt. Partial collections are supported.
- The server generates a payment number and timestamp, stores the description, optional external reference and responsible staff user, and persists the receipt and allocations in one transaction through the existing individual-payment service.
- Authorized users with `billing.credit_note` can correct an issued invoice by adding a reasoned credit note. The source invoice remains intact.
- Authorized users with `payments.reverse` can reverse a collection with a reason. The full receipt is reversed, including its allocations; the source payment and reversal history remain visible.
- The customer ledger history shows invoice debits, collections, credit notes and payment reversals with reference, date, amount, description and actor. List reads are paginated and searchable.

## Persistence and balance rules

There are no new tables or migrations for this module. It reuses `dinex_mess_customers`, `dinex_individual_orders`, `dinex_individual_order_invoices`, `dinex_individual_payments`, `dinex_individual_payment_allocations`, `dinex_individual_payment_reversals` and `dinex_individual_invoice_credit_notes`. Existing customer, order, invoice, payment, allocation and credit-note indexes support the list and balance queries.

Invoice outstanding is derived on the server as issued invoice total less allocations from posted, non-reversed payments and less credit notes. Summary totals, open invoices and transaction history are read in one read-only repeatable-read transaction so a concurrent posting cannot mix database snapshots in one response. The UI does not calculate or persist balances. Customer-facing online accounts and checkout remain external. Unallocated advances are managed through the existing `/payments` workflow and are not silently applied to an invoice by this screen.

## API and permissions

- `GET /api/udhaar`: requires `payments.view`; supports customer search and bounded pagination for outstanding invoices and transaction history.
- `POST /api/udhaar`: requires `payments.record`; validates the customer, amount, description, idempotency key and exact allocation total, then delegates financial posting to the existing payment transaction service. A posted Udhaar collection cannot contain an unallocated portion.
- `POST /api/invoices/:id/credit-notes`: existing owner-controlled invoice correction operation; requires `billing.credit_note`.
- `POST /api/payments/:id/reversal`: existing audited full-payment reversal; requires `payments.reverse`.

The routes enforce session, permission and same-origin checks on the server. Invoice locks and payment idempotency in the shared service prevent concurrent over-allocation and duplicate posting. Reversals and credit notes append actor/reason records rather than editing finalized financial history.

## Validation and limitations

Collection amounts use the existing decimal-to-paise validation and must not exceed the outstanding invoice balance. Collection descriptions and correction/reversal reasons are required. The recorded date is the server posting timestamp. Existing legacy payments may not always retain an actor; those are identified as legacy/actor unavailable in history, while new Udhaar records require an authenticated staff actor.

The module collects against already issued individual-order invoices; it does not create orders or invoices. Hospital billing remains in its separate hospital billing module. This does not implement supplier Udhaar, purchases, cashbook or a general double-entry ledger. Online customer identity and checkout remain external.

## Tests

The isolated HTTP operations suite verifies permission denial, customer invoice balances, ledger debit/credit/reversal history, required descriptions, partial collection, over-allocation rejection, idempotent retry and reversal restoring the persisted balance. The suite provisions a temporary schema inside the dedicated `dinex_superadmin_test` database and cleans it up after execution.
