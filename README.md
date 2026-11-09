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

Staff authentication and account management use local PostgreSQL. Follow [local database setup](docs/local-database.md) to provision the `dinex` database and create initial staff logins. Bootstrap accounts use `demopsps@` locally. Business workflows still use browser-local demo data and are not backed by PostgreSQL yet.

## Frontend routes

- `/` public five-slot menu (unsigned access)
- `/login` staff sign-in; `/dashboard` staff operations dashboard
- `/hospitals`, `/canteen`, `/catering`, `/cloud-kitchen`, `/orders`
- `/billing`, `/udhaar`, `/payments`, `/cashbook`
- `/dishes`, `/menu`, `/reports`, `/users`, `/settings`

## Current data boundary

`lib/store.tsx` still saves non-authentication demo state in the current browser's `localStorage`; it is not a shared database or authoritative business record. Staff auth and user management are database-backed with hashed passwords and revocable sessions. Customer accounts, customer order history and online checkout are intentionally not part of DINEX; the third-party online-ordering provider manages those. Provider handoff/menu sync is pending selection. DINEX meal slots are Tea, Breakfast, Lunch, Evening Tea and Dinner.

## Project workflow and architecture

- [Frontend-to-backend handoff](docs/development-workflow.md) — Sahil owns frontend modules; Aditi owns the backend. PostgreSQL-backed staff authentication is the first backend slice.
- [Module status and dependencies](docs/modules/README.md)
- [Architecture blueprint](docs/architecture.md)
- [Business lifecycle map](docs/workflow-map.md)
- [DINEX project skill](.agents/skills/dinex-project/SKILL.md)

The original static prototype files `index.html` and `app.js` remain at the root as legacy reference material; the Next.js app is the active local frontend.
