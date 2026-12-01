---
name: dinex-project
description: Use when designing, implementing, reviewing, or documenting work in the DINEX catering and hospital-meal product repository. Preserve its frontend-first Sahil/Aditi handoff, meal-service domain rules, module sequencing, and mock-data boundaries.
---

# DINEX Project Work

Apply this skill only to the DINEX repository. Read the repository `AGENTS.md` first; it contains the active project instructions and takes precedence if guidance conflicts. Treat this skill as a compact project guide, not as permission to expand a task.

## Ownership and delivery sequence

- Sahil owns frontend work. Aditi owns backend work.
- Work frontend-first, one module at a time. Complete and review the app shell and current module before broadening scope.
- Do not build APIs, database schemas, authentication services, or backend infrastructure unless Aditi explicitly requests backend implementation.
- Keep UI components behind a typed, replaceable service/data-access interface. Use realistic mock fixtures. Clearly label mock data/actions; never imply that mock changes are shared, production-persistent, or authoritative.
- After each frontend module, document it at `docs/modules/<module-name>.md` and update `docs/modules/README.md` with its status and dependencies.
- Keep `docs/architecture.md`, `docs/development-workflow.md`, `docs/workflow-map.md`, and the root README aligned with accepted project decisions. When a durable workflow or domain decision changes, update this skill too; keep detailed policies in the docs rather than duplicating them here.
- Current sequencing decision: inventory is deferred; do not start inventory work until it is requested again. Keep persisted expense postings and reversals visible in Cashbook cashflow/outflow totals rather than treating expense records as inventory activity.
- Whenever a change alters the implemented architecture, persistence, API boundaries, authentication/authorization, deployment, or data ownership, update `docs/architecture.md` in the same change so future developers can understand the current system. Include what exists now, important invariants, operational setup, and what remains mock or planned; do not document only the target architecture.

## Product-specific invariants

- DINEX owns hospital meal operations and institutional billing, plus staff-entered individual mess orders. Staff-entered and provider-originated individual orders normalize into one lifecycle and share kitchen, billing and reporting logic; preserve explicit source and provider references. Third-party software owns online customer accounts, carts, checkout and customer-facing history. Keep only minimal operational customer records needed to select, fulfill and bill mess orders; do not create customer login, cart, portal or general CRM.
- Support five daily meal slots: Tea, Breakfast, Lunch, Evening tea, Dinner. A hospital can have separate service orders per slot and date; a billing period may aggregate eligible slots into one invoice for that hospital.
- Orders describe requested service; kitchen operations record assignments, preparation, dispatch and delivery acceptance. A service order may be split across cooking centres.
- Keep requested, confirmed, prepared, dispatched and accepted quantities separate, with revisions and audit details. Do not invent which quantity is billable, refusal/cancellation charges, rate policies, GST math, or payment allocation order. Expose uncertain policies as configurable or mark them pending client confirmation.
- Invoices, payments, allocations, party balances and stock movements are distinct concepts. Preserve historical financial values; corrections are explicit and traceable.
- Individual mess invoices are explicitly issued only by the owner or a grant delegated by the owner. Payment receipts and allocations are separate immutable records; order status, invoice issuance and payment state never imply one another. Payment reversals and invoice credit notes preserve the original posting. Order correction/cancellation requires an actor, reason and audit event. Kitchen-centre routing for individual orders is deferred until its workflow is specified.
- Do not implement individual customer recurring plans in DINEX while the third-party platform owns online ordering. Keep provider connectivity contract-dependent and provider settlement separate until agreed.
- Two cooking centres are locations in one business. Keep preparation, dispatch/delivery destination and stock location distinct when the workflow needs them.
- Event catering bookings are a separate PostgreSQL workflow from hospital meal-slot orders. Events support multiple meal slots, expiring versioned quotes with explicit prices, GST treatment/SAC/rates and manually confirmed amounts, written accepted cancellation terms, owner-controlled service and cancellation invoices, due dates, separately recorded collections/allocations/refunds/reversals/credit notes, and audited kitchen quantities. The server may validate manually entered tax arithmetic and same-state/inter-state components, but never decides the legal classification or rate; an accountant/client must confirm these. Accepted bookings may be cancelled before invoice issuance or kitchen progress; an agreed positive fee is separately invoiced with manual confirmation. Planned catering quantities can be distributed among existing centres, while stage counts remain at quote-line level. Keep inventory consumption, route optimization and per-centre catering stage entry out of scope until requested.

## Frontend quality bar

Design for fast daily use by non-technical canteen staff: clear labels, readable tables, low-click workflows, accessible forms, useful loading/empty/error states, responsive layouts, and confirmation for destructive or financial actions. Keep invoice/order/report print output usable. Avoid decorative complexity and avoid copying reference products blindly.

Inspect the current UI and relevant project docs before editing; preserve useful patterns and make small, reviewable changes. Run available project checks and manually verify navigation, responsive layouts, forms and key interactions after a module change. Fix regressions before proceeding. Report changed files/features, checks performed, known incompleteness, and client decisions that block behavior.

## Project references

- [Architecture and domain model](../../../docs/architecture.md)
- [Frontend-to-backend ownership and handoff](../../../docs/development-workflow.md)
- [Business lifecycle map](../../../docs/workflow-map.md)
- [Frontend module status/dependencies](../../../docs/modules/README.md)
