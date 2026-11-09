# BGNx FoodHub — Next.js Frontend Demo

A responsive, multi-business FoodHub dashboard built with Next.js App Router, TypeScript, React and CSS. Each page has its own `src/app/<route>/page.tsx` file.

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:3000. Build for production with `npm run build`.

## Pages

- `/` Dashboard
- `/hospitals` Hospital records
- `/canteen` Four meal periods
- `/catering` Catering enquiries and quotations
- `/cloud-kitchen` Order lifecycle
- `/orders` All orders and invoices
- `/billing` Dish autocomplete, cart, subtotal, discount, GST, cash/UPI/credit
- `/udhaar` Outstanding balances and partial collections
- `/payments` Payment history
- `/cashbook` Inflow/outflow ledger and filters
- `/dishes` Master dish catalogue, price updates and archive
- `/menu` Meal period menus and public preview
- `/reports` Business and hospital reports
- `/users` Users and staff permission UI
- `/settings` Business logo, invoice branding and technical settings

## Important demo limitations

- All state is saved in browser `localStorage`, not in a database.
- The top-right role selector is a **demo switcher**. It is **not authentication**. No real permissions are enforced server-side. Do not deploy this frontend to protect financial or customer data.
- Razorpay, webhooks, email, WhatsApp, online ordering, QR publishing, printable tax invoices and backend storage are not integrated.
- GST controls are UI demonstrations. Confirm legal tax treatment and invoice rules with an accountant.
- Patient diet/medical records are not implemented. Production needs authorized access, privacy safeguards and hospital-specific separation.
- Billing prices are snapshotted into invoice items; editing catalogue prices does not change existing invoices.
- The cashbook demo shows invoice initial payments plus manual collections, with collections not duplicated in the invoice-entry list; production must use a normalized payment ledger.

## Branding

Change `--secondary` and `--accent` in `src/app/globals.css` to your exact Elementor brand hex values. The UI gradient uses `linear-gradient(90deg,var(--secondary) 0%,var(--accent) 100%)`.

## Production next steps

Build secure authentication, tenant/location-scoped RBAC on every API, relational database models, audit logging, server-side invoicing and payment reconciliation, upload storage, tax rules, online orders and gateway integrations.
