# Module Status

| Module | Status | Dependencies |
|---|---|---|
| [Public menu and staff dashboard](public-menu-and-dashboard.md) | Frontend demo | Menu data; staff auth uses PostgreSQL |
| [Staff authentication and user management](staff-user-management.md) | PostgreSQL backend connected | Local PostgreSQL setup in [local-database.md](../local-database.md) |
| [Individual mess orders](individual-orders.md) | PostgreSQL-backed staff/provider intake, audited lifecycle, owner-controlled invoice issuance, payment allocations/reversals and credit notes | Staff auth/grants, minimal operational customer records, menu/dish snapshots, shared kitchen queue, reporting |
| [Hospital operations](hospital-operations.md) | PostgreSQL APIs; hospital billing panel integrated; broader hospital screen remains localStorage | Staff auth/grants, canonical dishes; future rates and kitchen |
| [Hospital billing](hospital-billing.md) | PostgreSQL-backed invoices, explicit manual quantities/rates, partial receipts and reversals; API tested | Confirmed hospital orders, staff billing/payment permissions |
| [Weekly menu scheduling](weekly-menu.md) | PostgreSQL-backed dish and weekly menu screens, CSV import and public date read | Dish catalogue IDs; explicit menu publishing |
| [Procurement and expenses](procurement-and-expenses.md) | PostgreSQL APIs/schema applied and isolated API-tested; current UI remains localStorage demo | Suppliers, purchases, allocated supplier payments, reversals, expenses; inventory deferred |

Online customer accounts, checkout, carts and customer-facing order history remain with the third-party provider. DINEX may retain the minimum operational customer fields needed for staff to select customers and fulfill/bill mess orders; this is not a customer portal or general CRM. Hospital orders remain a distinct workflow.
