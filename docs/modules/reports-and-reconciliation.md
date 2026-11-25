# Reports and Reconciliation

## Current capabilities

`/reports` reads the database-backed individual order report and a permission-scoped operational/financial overview. Staff can select an operations date; hospital/individual order activity and event catering booking/guest-count status are filtered to that date. Catering finance adds invoice, credit note, posted collection, allocated receipt, unallocated advance and outstanding totals from persisted catering records. Invoice/customer outstanding, supplier payable, expenses and cashbook cards show current persisted totals rather than historical as-of-date balances.

## API and data ownership

- `GET /api/reports/overview?date=YYYY-MM-DD`: requires `dashboard.view` or `reports.view`; additionally includes sections allowed by the actor's existing hospital, order, billing, purchase and cashbook grants.
- `GET /api/reports/individual-orders`: report permission and filters are documented in [Individual mess orders](individual-orders.md).

Reports query the owning PostgreSQL entities and financial allocations; they do not store independent balances. Hospital, individual and catering invoices, posted payments, supplier purchases, supplier payment allocations, expenses and cashbook source events remain authoritative in their modules. Catering summary totals are all-time current balances; the operations date selector does not make catering or other financial totals historical as-of-date statements. The UI provides loading, empty/error and retry states.

## Limitations

This is an operational summary, not a reconciliation or accounting package. There is no bank statement matching, period-end close, historical balance reconstruction, configurable period reports, drill-down for every aggregate or report export for all summaries. Cashbook remains a calculated operational ledger, not double-entry accounting. Inventory is deferred and contributes no stock valuation report.

Do not imply historical as-of balances from the current totals. Reconciliation rules and required report formats remain pending business/accountant confirmation.
