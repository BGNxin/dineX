# Cashbook

## Purpose and ownership

Cashbook provides cash and bank account balances derived from PostgreSQL opening balances and movements. Expense, individual-payment, hospital-payment, supplier-payment and manual-income source records remain authoritative. The cashbook does not copy their financial postings into a second ledger.

## Screen and workflows

`/cashbook` supports account creation, account activation/deactivation, audit-history review, manual income, expense entry, cash/bank transfer, deposit, withdrawal, computed daily closing balances, and a searchable/paginated movement ledger. Each movement shows the account, reference, date, description and actor. The transaction filter supports account, direction, date range and text search. Reversals are routed to the source module; transfer reversals use the cashbook transfer reversal endpoint.

Account opening balance, direction and date are recorded when the account is created. They cannot be edited through the API. Corrections must be represented as separate financial transactions. Accounts with posted history are deactivated rather than deleted. Opening direction `out` represents an opening deficit/overdraft.

Cash deposits are transfers from a cash account to a bank account; withdrawals are transfers from a bank account to cash. Account transfers have two paired account movements and do not count as business income or expense. Balances may be negative; no overdraft rule was supplied. Daily closing is calculated from persisted movements for the selected date and is not a locked close, reconciliation, or bank statement match.

## API and permissions

- `GET /api/cashbook`: `cashbook.view`; paginated combined source ledger, summaries and account/direction/date/search filters.
- `POST /api/cashbook`: `cashbook.create`; idempotent manual inflow, requiring an active account.
- `POST /api/cashbook/:id/reversal`: `cashbook.update`; row-locked, reasoned manual-entry reversal.
- `GET /api/cashbook/accounts`: account list and balances; permits staff with relevant Cashbook, payment, billing or purchase view/post grants.
- `POST /api/cashbook/accounts`: `cashbook.create`; creates a cash/bank account with an immutable opening-balance snapshot and audit event.
- `GET /api/cashbook/accounts/:id`: `cashbook.view`; account details and change history.
- `PATCH /api/cashbook/accounts/:id`: `cashbook.update`; name, bank details and active state only; attempts to edit opening balance/type are rejected.
- `GET /api/cashbook/closing?date=YYYY-MM-DD`: `cashbook.view`; computes per-account prior/day movements and closing balances.
- `GET /api/cashbook/transfers`: `cashbook.view`; paginated transfer history with date/account filters.
- `POST /api/cashbook/transfers`: `cashbook.create`; idempotent transfer/deposit/withdrawal with account locks and direction validation.
- `POST /api/cashbook/transfers/:id/reversal`: `cashbook.update`; locks the original and appends a reasoned reversal and event.
- `GET /api/export/cashbook` and `/api/export/cashbook_transfers`: `cashbook.view` CSV exports.

Payment and expense entry screens submit `accountId` to their existing APIs. The server verifies that the account is active and that cash uses a cash account while bank/UPI uses a bank account. Existing reversal routes retain their existing permissions and history.

## Database entities

- `dinex_cashbook_accounts`, `dinex_cashbook_account_events`: account profile, opening balance and audited changes.
- `dinex_cashbook_entries`, `dinex_cashbook_entry_reversals`, `dinex_cashbook_entry_events`: manual income and corrections.
- `dinex_cashbook_transfers`, `dinex_cashbook_transfer_reversals`, `dinex_cashbook_transfer_events`: paired movements and reversals.
- Nullable `account_id` foreign keys on manual entries, expenses, and individual, hospital and supplier payments.
- The shared SQL projection in `lib/server/cashbook-events.ts` combines original entries, source payments/expenses, opening balances, transfers and reversal movements.

Historical source postings remain unassigned because their original cash/bank account cannot be inferred safely. The screen/API reports their net separately. Do not backfill them to an account based on payment method alone.

## Verification and limitations

The additive Cashbook migration is `db/migrations/20261125_cashbook_accounts.sql`; `db/schema.sql` contains the same structures for isolated/fresh schemas. It was applied to the verified local `dinex` database only after creating a custom-format backup outside the repository. The isolated E2E suite exercises account permissions, opening balances, duplicate transfers, method/account validation, computed closing, paired balances and reversals, plus source posting/reversals. Payment source tables remain the authoritative invoice/purchase allocation ledgers.

This is an operational cashbook, not double-entry accounting. It does not implement bank-statement imports/reconciliation, locked end-of-day close, account overdraft policy, interest/fees, or accounting period controls. Daily closing and net balances must not be described as reconciled bank balances. Local demo accounts are created only by the guarded repeatable demo seed script.
