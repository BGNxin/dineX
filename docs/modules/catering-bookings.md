# Catering Bookings

## Purpose and boundary

`/catering` records event catering enquiries/bookings independently from the five-slot daily hospital service-order workflow. A booking stores party/contact details, event date, one or more meal slots, guest count and menu notes. It does not create hospital orders, customer accounts or inventory movements.

Quote lines can reference canonical dishes or describe event-specific items. Staff enter quantity, rate and tax amount explicitly for each quote line; DINEX does not select a tax rate or calculate tax. Quotes are versioned and retain item snapshots. Client acceptance is recorded by staff with a reason. Invoicing is a separate owner-authorized action requiring explicit manual confirmation of every billed quantity, rate and tax amount. Payments are posted separately, may remain as advances or be allocated to invoices, and can be reversed. Credit notes preserve corrections. Payment allocation and credit-note limits are enforced transactionally and by database triggers. Event fulfillment tracks planned, prepared, dispatched and accepted quantities per accepted quote line, with actor-attributed corrections.

## Screens and workflow

Staff with access can create a multi-slot booking, search/filter the register, correct it with a reason, and record status changes. The commercial workspace issues quote revisions, records client decisions, and captures kitchen progress. An owner issues an invoice only after reviewing manually entered bill quantities and amounts. Staff with payment permission record receipts and allocations; owner permissions control reversals and credit notes. The booking view exposes invoice, payment, allocation and audit history. Lists are paginated and searchable by party/contact/phone.

Booking states: `requested` → `confirmed` → `completed`, or eligible `requested`/`confirmed` → `cancelled`. Accepted quotes confirm a request. Once an accepted quote, invoice, payment or kitchen activity exists, booking details cannot be edited or the booking cancelled through the ordinary booking endpoint. Completion after quote acceptance requires an accepted kitchen quantity for every planned line. Financial lifecycles remain separate: quote decision is not invoice issuance; invoice issuance is not payment; receipt is not allocation. Records are not hard-deleted.

## API, persistence and permissions

- `GET /api/catering`: `catering.view`, paginated list with optional `q` and `status` filters.
- `POST /api/catering`: `catering.create`, validated event and contact fields, same-origin request, persisted idempotency key, created event in one transaction.
- `GET /api/catering/:id`: `catering.view`, booking plus audit history.
- `PATCH /api/catering/:id`: `catering.update` for edits/confirmation/completion; `catering.cancel` for cancellation. Edits and status changes require a reason, lock the booking row and append audit history transactionally.
- `GET/POST /api/catering/:id/quotes`: read/issue versioned quotes; create requires `catering.update`.
- `PATCH /api/catering/:id/quotes/:quoteId`: records accepted/rejected/withdrawn client decision with reason; `catering.update`.
- `GET/POST /api/catering/:id/invoices`: read or explicitly issue an invoice; creation requires `billing.create` and manual confirmation of each billed quantity/rate/tax amount.
- `GET/POST /api/catering/:id/payments`: read ledger or post receipt; `payments.view`/`payments.record`. Collections require an active cashbook account.
- `POST /api/catering/payments/:paymentId/allocations`: allocates an unallocated receipt across this booking's invoices; `payments.record`.
- `POST /api/catering/payments/:paymentId/reversal`: audited owner-authorized reversal; `payments.reverse`.
- `POST /api/catering/invoices/:invoiceId/credit-notes`: owner-authorized correction bounded by invoice outstanding; `billing.credit_note`.
- `GET /api/catering/kitchen` and `PATCH /api/catering/fulfillment/:fulfillmentId`: `kitchen.view/update`, accepted quote queue and audited prepared/dispatched/accepted counts.
- `GET /api/export/catering`: `catering.view`, CSV export.

Tables: `dinex_catering_bookings`, booking slots/events, quotes/lines, fulfillments/events, invoices/lines, credit notes, payments, allocation batches/allocations, reversals and financial events. Dish and cashbook-account foreign keys preserve canonical references. Financial posting is transactional and idempotent; row locks and database guards prevent allocation/credit over-posting. Finalized lines, allocations, credit notes and audit history reject mutation. Additive migrations: `db/migrations/20261125_catering_bookings.sql` and `db/migrations/20261125_catering_commercial_workflow.sql` (the latter adds tax registration/note fields to the business profile).

## Limitations and dependencies

Centre assignment/routing, inventory consumption, purchase links, cancellation charges, payment refunds, tax-rate calculation and tax-policy configuration are not implemented. The tax registration ID and invoice tax note are descriptive only. CSV export includes booking, slots and commercial balance summaries, not a full ledger statement. The UI uses PostgreSQL only and shows loading, error/retry and empty states.

## Pending client decisions

Confirm cancellation terms, quote expiry/contract terms, permitted changes after acceptance, invoice due-date rules, whether refunds are needed, final invoice/quote print requirements and applicable tax rules with the client/accountant. The application currently requires manual tax amount entry and has no tax calculation.
