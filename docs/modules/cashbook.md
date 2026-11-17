# Cashbook

## Purpose

Provide a PostgreSQL-backed view of recorded business cash inflows and outflows. The cashbook is a projection over source records plus a small manual-inflow ledger; it does not copy or replace expense, customer-payment, hospital-payment or supplier-payment records.

## Screen and workflow

The `/cashbook` screen fetches totals and a paginated transaction list from `GET /api/cashbook`. Staff can search the ledger, filter inflows/outflows, load another page, record a manual inflow, or create a persisted expense through `POST /api/expenses`. Customer, hospital and supplier payments appear from their own payment records. The screen allows eligible reversals with a required reason and routes each correction to that source module's reversal endpoint.

The ledger distinguishes the original transaction from its reversal. Balances are calculated from both posted movements, so a reversal offsets the original without erasing it. The summary includes total inflow, total outflow, cash-only balance and net balance. These are operational totals, not a reconciled accounting balance or opening-balance system.

## API and permissions

- `GET /api/cashbook`: requires `cashbook.view`; supports bounded search, direction and date filters with offset pagination.
- `POST /api/cashbook`: requires `cashbook.create`; records manual inflows with a date, category, amount, method, generated/optional reference, description and idempotency key. Outflows are rejected to avoid duplicating expenses and payments.
- `POST /api/cashbook/:id/reversal`: requires `cashbook.update`; locks the entry and appends a reasoned reversal and event.
- `GET /api/export/cashbook`: requires `cashbook.view`; exports the same combined source ledger, including reversals.

Reversals of expenses, supplier payments, hospital receipts and individual receipts are delegated to `/api/expenses/:id/reversal`, `/api/supplier-payments/:id/reversal`, `/api/hospital-payments/:id/reversal` and `/api/payments/:id/reversal`. Those endpoints enforce their own permissions and retain their source history.

Expense entry requires `cashbook.create`; the server stores category, amount, method, date and description with an idempotency key and actor event. Expense reversals require `cashbook.update`. There is no separate expense page; expense records and their corrections are managed from the Cashbook screen.

## Database entities

- `dinex_cashbook_entries`: manual posted inflows with amount, method, date, reference, idempotency hash and creator.
- `dinex_cashbook_entry_reversals`: one append-only reversal per manual entry, with actor and reason.
- `dinex_cashbook_entry_events`: posting/reversal audit events.
- Source projection reads `dinex_expenses`, `dinex_supplier_payments`, `dinex_hospital_payments`, `dinex_individual_payments` and their reversal tables.

Foreign keys restrict deleting source/audit records. Idempotency uniqueness and database transactions protect manual posting; a row lock and unique reversal constraint prevent duplicate manual reversal.

## Dependencies and limitations

Amounts come from persisted source transactions, not browser calculations. Current source payment timestamps are used as transaction dates for payment records. There are no cash/bank account entities, opening balances, transfers, daily close, reconciliation, imported bank statements, expense categories, or general ledger journal/accounting rules. The summary must not be used as a reconciled statement. Outflows cannot be entered directly here; use Expenses or the relevant payment module.

The development database has the additive three-table Cashbook schema applied to its verified local `dinex` database. The isolated API suite exercises permission checks, manual inflow posting, idempotency, search, reversals, balance offsets and CSV export. No development business records were created as part of that verification.
