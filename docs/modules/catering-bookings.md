# Catering Bookings

## Purpose and boundary

`/catering` records event catering enquiries/bookings independently from the five-slot daily hospital service-order workflow. A booking stores party/contact details, event date, one or more meal slots, guest count, event venue/state and optional recipient GST details. It does not create hospital orders, customer accounts or inventory movements.

Quote lines can reference canonical dishes or describe event-specific items. Staff enter quantity, rate, tax treatment, SAC and tax amounts explicitly for each taxable line; DINEX validates supplied calculations and same-state/inter-state tax components but never chooses a GST classification or rate. Quotes are versioned, retain immutable item/terms snapshots and require a validity date (or configured validity period) plus written cancellation terms. An expired offer cannot be accepted. Client acceptance is recorded by staff with a reason. Invoicing is a separate owner-authorized action requiring explicit manual confirmation of every billed quantity, rate and tax amount, with a due date (entered or configured). Service invoice issuance is guarded against the 30-day GST service-invoice deadline. For businesses configured as registered micro/small suppliers, invoice issuance requires a recorded acceptance/deemed-acceptance date and prevents a due date later than 45 days after it. These date checks are operational guardrails and must be confirmed by the business's tax adviser for the actual transaction and applicable law.

Accepted cancellation terms and fees are snapshotted on the quote. A booking with an accepted quote may be cancelled only before invoice issuance and recorded kitchen progress; cancellation records actor, reason, fee/tax values and idempotency key. If the agreed fee is positive, an owner may issue a separate cancellation invoice after manually confirming tax treatment, due date and supply date. Cancellation does not silently refund posted collections. Refunds are separate owner-authorized cashbook outflows, may apply to an unallocated advance or a specific invoice allocation, and increase invoice outstanding for the refunded allocated amount. Refunds cannot exceed the applicable posted receipt/allocation and block reversal of that payment. Payment reversals and credit notes preserve history.

Accepted quote lines may be distributed across active cooking centres. Assignment totals cannot exceed the accepted quantity. Assignment changes are audited and locked once kitchen progress is recorded. Kitchen stages remain aggregate to each quote line; per-centre preparation/dispatched/accepted quantities and inventory consumption are not implemented.

## Screens and workflow

Staff with access can create a multi-slot booking, search/filter the register, correct it with a reason, and record status changes. The commercial workspace issues quote revisions, records client decisions, captures centre assignments and kitchen progress. An owner issues a service or eligible cancellation invoice only after reviewing manually entered billed quantities, rates and tax. Staff with payment permission record receipts and allocations; owner permissions control refunds, reversals and credit notes. The booking view exposes invoice, payment, allocation, refund and audit history. Lists are paginated and searchable by party/contact/phone.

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
- `POST /api/catering/payments/:paymentId/refund`: records an idempotent owner-authorized refund against an advance or one of the payment's invoice allocations; `payments.refund`.
- `POST /api/catering/invoices/:invoiceId/credit-notes`: owner-authorized correction bounded by invoice outstanding; `billing.credit_note`.
- `GET /api/catering/kitchen` and `PATCH /api/catering/fulfillment/:fulfillmentId`: `kitchen.view/update`, accepted quote queue and audited aggregate prepared/dispatched/accepted counts.
- `POST /api/catering/fulfillment/:fulfillmentId/assignments`: assigns planned quantities to active centres; `kitchen.update`.
- `GET/POST /api/kitchen/centres`: list/create the existing cooking-centre records; `kitchen.view/update`.
- `GET/PATCH /api/business-profile`: owner-controlled tax profile and default quote/payment terms; `settings.view/update`.
- `GET /api/export/catering`: `catering.view`, CSV export.

Tables: `dinex_catering_bookings`, booking slots/events, quotes/lines, cancellations, fulfillments/events/centre assignments, invoices/lines, credit notes, payments, allocation batches/allocations, reversals, refunds and financial events. Tax profile and quote/payment terms use `dinex_business_profile`; dish and cashbook-account foreign keys preserve canonical references. Financial posting is transactional and idempotent; row locks and database guards prevent allocation, credit and refund over-posting. Finalized lines, allocations, refunds, credit notes and audit history reject mutation. Additive migrations: `db/migrations/20261125_catering_bookings.sql`, `db/migrations/20261125_catering_commercial_workflow.sql`, and `db/migrations/20261201_catering_terms_tax_refunds_routing.sql`.

## Limitations and dependencies

Tax rate/classification selection remains a manual business/accountant decision; there is no rate table, automatic GST selection, e-invoice submission, refund-to-bank reconciliation or legally authoritative tax filing. Quote expiry is enforced when a decision is submitted, not by a scheduled expiry job. Centre assignments represent planned quantities only; kitchen progress remains at quote-line level, with no per-centre stage totals, inventory consumption or route optimization. CSV export includes booking, slots and commercial balance summaries, not a full ledger statement. The UI uses PostgreSQL only and shows loading, error/retry and empty states.

## Pending client decisions

The owner must confirm GST registration, supply classification/SAC/rate, venue/place-of-supply facts, invoice timing and due terms with the tax adviser. Confirm quote-validity defaults, cancellation contract wording/fee policy, any refund approval policy beyond the owner permission, and final quote/invoice print requirements with the client. No GST amount or classification is assumed by the app.
