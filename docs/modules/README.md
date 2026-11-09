# DINEX Frontend Module Status

This index tracks Sahil’s frontend work and the later Aditi backend handoff. “Planned” means no reviewed module implementation or module-specific handoff document exists yet. The static prototype is not counted as a production-ready module. Follow [the frontend-to-backend workflow](../development-workflow.md).

| Order | Module | Frontend status | Dependencies | Backend status |
|---:|---|---|---|---|
| 1 | App shell and dashboard | Planned — refactor static prototype into reusable views/components | Mock service adapter | Not started; after frontend handoff |
| 2 | Customers and hospitals | Planned | App shell | Not started |
| 3 | Daily orders and revisions | Planned | Customers, meal slots, locations | Not started |
| 4 | Kitchen operations | Planned | Orders, assignments | Not started |
| 5 | Billing and invoices | Planned | Fulfilled orders; billable quantity/GST policies pending | Not started |
| 6 | Payments and customer ledgers | Planned | Invoices; allocation policy pending/configurable | Not started |
| 7 | Suppliers and Udhaar | Planned | Party identity/ledger contract | Not started |
| 8 | Purchases and expenses | Planned | Suppliers, locations | Not started |
| 9 | Menu publishing | Planned | Meal slots, customer visibility policies | Not started |
| 10 | Basic inventory | Planned | Purchases, units, locations | Not started |
| 11 | Reports and settings | Planned | Agreed metrics, filters and permissions | Not started |

Create `docs/modules/<module-name>.md` when implementation of that frontend module begins. Each document should cover purpose, users, screens, journeys, fields, states, validation, assumed permissions, dependencies, mock behavior, print/export, unresolved questions and service/API contract needs.
