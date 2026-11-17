# Module Status

| Module | Status | Dependencies |
|---|---|---|
| [Public menu and staff dashboard](public-menu-and-dashboard.md) | Frontend demo | Menu data; staff auth uses PostgreSQL |
| [Staff authentication and user management](staff-user-management.md) | PostgreSQL backend connected | Local PostgreSQL setup in [local-database.md](../local-database.md) |
| [Individual mess orders](individual-orders.md) | PostgreSQL-backed staff/provider intake, audited lifecycle, owner-controlled invoice issuance, payment allocations/reversals and credit notes | Staff auth/grants, minimal operational customer records, menu/dish snapshots, shared kitchen queue, reporting |
| [Hospital operations](hospital-operations.md) | `/hospitals` screen and APIs use PostgreSQL for hospital CRUD, five-slot daily orders, confirmation/correction history, fulfillment quantities and cancellation | Staff auth/grants, optional canonical dishes, explicit hospital billing; agreements and kitchen workflow deferred |
| [Canteen and daily catering overview](canteen.md) | `/canteen` reads the published day's menu and paginated hospital order quantities from PostgreSQL; links to the owning operational screens | Published menus, hospital orders, staff mess orders and hospital billing |
| [Hospital billing](hospital-billing.md) | PostgreSQL-backed invoices, explicit manual quantities/rates, partial receipts and reversals; API tested | Confirmed hospital orders, staff billing/payment permissions |
| [Customer Udhaar and receivables](udhaar.md) | `/udhaar` reads PostgreSQL invoice balances and transaction history; partial collections, credit notes and payment reversals use existing audited financial records | Individual orders/invoices, operational customers, payment allocations, billing/payment permissions |
| [Weekly menu scheduling](weekly-menu.md) | PostgreSQL-backed dish and weekly menu screens, CSV import and public date read | Dish catalogue IDs; explicit menu publishing |
| [Procurement and expenses](procurement-and-expenses.md) | `/purchases` connects suppliers, purchases and payables; expense records are PostgreSQL-backed through APIs; the Cashbook screen and ledger now use PostgreSQL | Suppliers, purchases, payments, expenses, cashbook ledger; inventory deferred |
| [Cashbook](cashbook.md) | PostgreSQL-backed aggregate ledger for manual inflows, expenses and posted/reversed customer, hospital and supplier payments | Existing expense and payment workflows; `cashbook.view/create/update` or payment reversal grants |

Online customer accounts, checkout, carts and customer-facing order history remain with the third-party provider. DINEX may retain the minimum operational customer fields needed for staff to select customers and fulfill/bill mess orders; this is not a customer portal or general CRM. Hospital orders remain a distinct workflow.
