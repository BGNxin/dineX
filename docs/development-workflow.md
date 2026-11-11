# DINEX Frontend → Backend Delivery Map

**Owners:** Sahil — frontend; Aditi — backend

**Delivery order:** Frontend first, review and document it, then backend implementation and integration.
**Scope:** Collaboration and handoff sequence. Business workflows are in [workflow-map.md](workflow-map.md); domain and technical boundaries are in [architecture.md](architecture.md).

## Ownership boundary

- **Sahil owns:** responsive web UI, app shell, views/components, frontend interaction states, accessibility, realistic mock fixtures, a replaceable data-access interface, frontend checks, and module documentation.
- **Aditi owns:** after frontend handoff, backend API/domain implementation, persistence, server-side validation and authorization, transactional rules, migrations, and backend tests/infrastructure.
- **Together:** agree API/data contracts before they become UI assumptions, review unresolved business policies, accept module handoffs, and resolve integration mismatches.

The frontend shell is established. PostgreSQL-backed staff authentication and account management are in place, and individual mess orders now have a PostgreSQL-backed staff/provider-neutral flow. Continue module-by-module: keep UI code behind route handlers/service adapters, migrate one business module at a time, and preserve unresolved business policies as configurable or pending. Do not treat browser-local demo state as shared or authoritative.

## End-to-end handoff map

```mermaid
flowchart TD
  Start[Agree architecture boundaries and open business questions] --> Shell[Sahil: modularize shell, design system and navigation]
  Shell --> Mock[Sahil: add typed mock data and replaceable service adapter]
  Mock --> UI[Sahil: build frontend modules in dependency order]
  UI --> Docs[Sahil: document each module and update status/dependencies]
  Docs --> Review[Joint review: responsive behavior, states, contract and pending policies]
  Review -->|Changes needed| UI
  Review -->|Frontend accepted| FEComplete[Frontend milestone accepted]
  FEComplete --> Handoff[Sahil hands off contracts, fixtures, screens and acceptance notes]
  Handoff --> Backend[Aditi: implement backend modules and API contracts]
  Backend --> ContractCheck[Joint: compare API responses/errors with frontend adapter]
  ContractCheck -->|Mismatch| Backend
  ContractCheck -->|Compatible| Integrate[Connect API adapter; retain mock adapter for local UI work]
  Integrate --> Verify[Joint: end-to-end, financial invariants, permissions and responsive regression review]
  Verify -->|Defect| Backend
  Verify -->|Accepted| Release[Release candidate]
```

## Frontend phase: Sahil

### 0. Baseline and shell

Inspect the existing app/docs and keep useful product language or patterns, while avoiding a single-file expansion. Sahil's Next.js project has been extracted to the repository root: `app/` routes, `components/`, `lib/`, and root Next.js configs. The older `index.html` + `app.js` demo remains as legacy reference. The imported Next.js state provider currently persists demo records in browser `localStorage`; replace/encapsulate it behind an explicit mock service adapter before adding module behavior. Do not treat this browser state as backend persistence.

Keep the existing root folders as the start of a modular structure and organize feature-specific UI and data access without duplicating shell components. If the imported screen layout needs refactoring, use a structure such as:

```text
src/
  app/          routes, navigation, page shell
  components/   shared tables, forms, dialogs, badges, empty/loading/error states
  features/     one directory per business module
  data/         mock fixtures and mock service adapter
  services/     typed API/service interfaces and adapter selection
  styles/       tokens, typography, layout and responsive rules
  utils/        formatting and non-authoritative display helpers
docs/modules/   module specs and handoff contracts
```

Build/review the shell, dashboard, typography, spacing, colors, common controls, mobile navigation and error/empty/loading patterns before deeper features. Replace implicit local-only persistence with an explicitly labelled mock adapter. Do not suggest mock edits are shared, durable, or authoritative financial records.

### 1. Implement, document and review one frontend module at a time

For each module below, Sahil completes the visible workflow, mock service contract, responsive/manual review and module doc before moving on. Keep unknown rules configurable or marked pending; never choose a billable quantity, GST amount, refund policy or rate rule by assumption.

| Order | Frontend module | Depends on |
|---:|---|---|
| 1 | App shell and dashboard | Shared components, mock adapter |
| 2 | Hospitals and institutional accounts | App shell, institutional account contract |
| 3 | Hospital daily orders and quantity revisions | Hospitals, meal slots, locations |
| 3a | Individual mess orders (staff + provider intake) | Staff auth/permissions, minimal operational customer lookup, menu/dishes |
| 4 | Kitchen preparation, dispatch and acceptance | Orders, kitchen assignment contract |
| 5 | Billing and printable invoices | Orders/fulfillment, pending billing policies |
| 6 | Payments and customer ledgers | Invoice contract, allocation policy marked pending/configurable |
| 7 | Suppliers and supplier Udhaar | Party/ledger contract |
| 8 | Purchases and expenses | Suppliers, locations |
| 9 | Weekly/day-wise menu publishing | Meal slots, customer/menu visibility policies |
| 10 | Basic inventory | Purchases, units, locations, movement model |
| 11 | Reports and settings | Agreed metrics, filters and role assumptions |

Cloud/online customer identity, checkout, customer-facing order history and recurring plans remain with the third-party provider. Staff-entered and provider-originated one-time mess orders share one normalized internal order lifecycle and downstream kitchen, billing and reporting path. Keep operational customer fields minimal; do not implement customer login, checkout or a general CRM. Provider endpoint connectivity remains contract-dependent.

### Frontend module acceptance checklist

- Navigation and page shell are consistent; the module works at desktop and narrow mobile widths.
- Core journey, search/filter, validation, save/cancel, empty/loading/error states and confirmation dialogs are represented.
- Financial and destructive actions show a review/confirmation step; uncertain policy fields are marked pending or configurable.
- The feature calls only its typed service/repository interface. Mock and API adapters share the same contract.
- Mock fixtures are realistic and labelled, including relevant exception states. Do not rely on `localStorage` as a production database or claim mock edits persist across users.
- Print/export behavior is specified; invoice and operational sheet layouts are print-friendly where applicable.
- A concise `docs/modules/<module>.md` exists and [module status](modules/README.md) is updated.
- Sahil records screenshots/notes, checks run, known limitations, contract needs and unresolved client decisions in the handoff.

## Handoff package: Sahil → Aditi

When the frontend milestone is accepted, hand off:

1. Source branch/commit and run instructions.
2. Module inventory and accepted screen journeys, with screenshots for key states.
3. TypeScript request/response types and mock-service method signatures.
4. Field validation, pagination/filtering needs, status transitions and permission assumptions.
5. Error/loading/empty behavior and idempotency expectations for writes.
6. Print/export format expectations and data needed for historical snapshots.
7. Pending policy/client decisions, clearly separated from implemented assumptions.
8. Module documentation index and list of frontend checks/manual review completed.

No frontend view should depend on backend table names. Aditi should implement the agreed API contract behind the adapter; if a business rule or API shape must change, update the shared contract and affected module doc before UI/API diverge.

## Backend phase: Aditi

After frontend acceptance and handoff, Aditi implements backend modules in compatible dependency order. Suggested sequence: staff auth → minimal operational customer lookup and shared individual order intake (staff and provider adapters) → menu reference and schedules → hospital service orders/revisions → shared kitchen fulfillment → billing → payments/party ledgers → suppliers/procurement/receiving → inventory movements → expenses/reports/settings. Third-party online-ordering integration is contract-dependent; normalized provider intake must reuse the individual order domain logic. Hospital orders remain a distinct model/workflow. API, database and infrastructure belong to the backend phase when explicitly requested; unrelated frontend demo modules remain mock-backed until migrated.

Backend acceptance for each module:

- Implements the shared contract and publishes OpenAPI/request/response examples.
- Enforces authorization and business invariants on the server; frontend visibility is not security.
- Provides stable IDs, timestamps, pagination, validation errors and idempotency for retryable writes.
- Preserves immutable financial/stock history and uses compensating records for corrections.
- Adds backend unit/integration tests for the module’s rules, especially financial invariants.
- Supplies a staging endpoint/fixture so Sahil can exercise the API adapter without changing view logic.

Do not finalize business behavior that remains pending. Configure the policy only after the client decision is recorded and tests cover it.

## Integration and release checkpoints

1. **Contract check:** mock adapter and API adapter conform to the same types and examples.
2. **Vertical slice:** one journey runs from frontend action through API/persistence and back to a refreshed UI.
3. **Integrity review:** quantity revisions, fulfillment discrepancies, invoice snapshots, partial/multiple allocations, supplier credit and stock movements are checked against architecture decisions.
4. **Regression review:** navigation, permissions, responsive layout, form states and print output are rechecked after integration.
5. **Release readiness:** staging data, migration/backup procedure, access grants, audit visibility and known open decisions are reviewed together.

## Decisions that must remain visible blockers to specific behavior

- Billable hospital quantity and treatment of prepared-but-rejected food.
- Hospital agreement/rate dimensions, billing schedule and rate changes.
- Whether one service order may split across centres and who can reassign it.
- Provider identity, payload/signature/retry behavior, customer-reference mapping and payment/cancellation/refund settlement contract.
- Whether phone is required for operational mess customer records and whether staff-entered orders are accepted immediately.
- Individual recurring meal plans remain out of DINEX scope unless the product boundary is changed.
- Shared versus separate kitchen stock, receipt ownership and transfer process.
- GST/tax treatment, rounding and discounts after accountant confirmation.
- Consolidated invoicing legal bill-to relationship; consolidated reporting can proceed separately.
- Payment allocation order, advances, refund approval, public menu prices and online-order approval.

## Current status

This document defines the collaboration flow; it does not claim all frontend modules are complete. The individual mess-order module is implemented as a vertical slice with PostgreSQL-backed staff entry, provider-authenticated intake, kitchen status, explicitly issued owner-controlled invoices, independent payment allocations and source reports. Its browser screens still need visual/manual review; the provider-specific payload contract and pending tax/payment policies remain unresolved. Other business modules remain mock-backed until separately migrated. See [docs/modules/README.md](modules/README.md) for current module status and dependencies.
