# DINEX

DINEX is a catering, hospital meal supply and mess-management frontend. The Sahil Next.js App Router project has been moved to the repository root: `app/` contains the routes, `components/` contains shared UI, and `lib/` contains demo data and client state.

## Run locally

From the repository root:

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Other scripts are `npm run typecheck`, `npm run build`, and `npm start` after a production build.

## Local staff database

Staff authentication and account management use local PostgreSQL. Follow [local database setup](docs/local-database.md) to provision the `dinex` database and create initial staff logins. Bootstrap accounts use `demopsps@` locally. Individual mess orders, hospital records and meal-slot orders, dishes and weekly menus, hospital invoices/payments, suppliers, purchases/payables and expenses have PostgreSQL schemas and API operations. The billing, dishes and weekly-menu screens call those APIs; the broader hospital, supplier, purchase, Udhaar and cashbook screens still use browser-local demo state. See the [backend audit](docs/backend-audit.md) and [module status](docs/modules/README.md).

## Frontend routes

- `/` public five-slot menu (unsigned access)
- `/login` staff sign-in; `/dashboard` staff operations dashboard
- `/hospitals`, `/canteen`, `/catering`, `/cloud-kitchen` (shared individual-order queue and legacy demo orders), `/orders` (staff entry and shared individual orders)
- `/billing`, `/udhaar`, `/payments`, `/cashbook`
- `/dishes`, `/menu`, `/reports`, `/users`, `/settings`

## Current data boundary

`lib/store.tsx` still saves legacy hospital and other demo state in the current browser's `localStorage`; it is not a shared database or authoritative business record. The operational billing, dishes and weekly-menu pages use PostgreSQL APIs, while the broader hospital, supplier, purchase, Udhaar and cashbook pages remain demo-only. Invoice issuance is owner-controlled and does not imply payment; payment receipt and invoice balance are separate. Staff-entered and provider-originated orders share the same normalized model. Provider intake requires server-configured `ORDER_PROVIDER_NAME` and `ORDER_PROVIDER_TOKEN`; it is not a live provider integration yet. DINEX may keep minimal operational customer fields for selection and billing; customer accounts, login, checkout and customer-facing order history remain with the third-party provider. Hospital ordering is a distinct workflow. Kitchen-centre assignment for individual orders is deferred. DINEX meal slots are Tea, Breakfast, Lunch, Evening Tea and Dinner.

## Project workflow and architecture

- [Frontend-to-backend handoff](docs/development-workflow.md) — Sahil owns frontend modules; Aditi owns the backend. Staff authentication, individual orders, and hospital/menu/procurement/expense API slices are PostgreSQL-backed; existing screens for the latter modules remain local demo state.
- [Module status and dependencies](docs/modules/README.md) — includes the PostgreSQL-backed individual mess order flow and provider integration boundary
- [Backend audit and API inventory](docs/backend-audit.md) — database coverage, endpoints, missing workflows and readiness checks
- [Architecture blueprint](docs/architecture.md)
- [Business lifecycle map](docs/workflow-map.md)
- [DINEX project skill](.agents/skills/dinex-project/SKILL.md)

The original static prototype files `index.html` and `app.js` remain at the root as legacy reference material; the Next.js app is the active local frontend.
