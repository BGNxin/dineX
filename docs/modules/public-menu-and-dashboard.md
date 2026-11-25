# Public Menu and Staff Dashboard

## Purpose and users
The public menu lets unsigned visitors see the current five-slot menu. The dashboard is the operational workspace for staff roles (staff, manager, admin and super admin).

## Screens and journeys
- `/`: public read of the published PostgreSQL weekday menu for Tea, Breakfast, Lunch, Evening Tea and Dinner.
- `/login`: staff username/password sign-in, then `/dashboard`.
- `/dashboard`: operational summary and links filtered by the authenticated staff member's explicit permissions.
- Operations routes require an authenticated staff session and the module's permission.

## Data, states and validation
The public menu reads `GET /api/menu/public?date=YYYY-MM-DD`; its menu entries reference the canonical dish catalogue and appear only when published and available. Date navigation offers Yesterday, Today and Tomorrow using the visitor's local date. A weekly schedule may designate one special dish per weekday; when present, the public screen shows a prominent callout above the meal list and marks the dish in its meal card. While the menu loads, the special-card area has its own shimmer skeleton. If no special is published, a gold-accented empty card explains that the next published highlight will appear there; it never supplies a mock dish. Menu slot keys: `tea`, `breakfast`, `lunch`, `eveningTea`, `dinner`. No cart, customer login, customer order history or customer portal are maintained by DINEX. Third-party software owns online checkout and customer identity. A separate individual mess-order module retains operational customer lookup fields and normalized orders without taking over provider checkout.

The staff dashboard reads `GET /api/reports/overview?date=YYYY-MM-DD`. The API only returns summaries allowed by the current user's grants; the UI displays loading, error/retry and empty/permission-aware states. `/reports` uses the same overview API for date-scoped hospital/individual activity and current persisted invoice, collection, payable, expense and cashbook totals, together with the individual-order report endpoint. Financial totals are not historical as-of-date balances, and these are operational summaries, not a full accounting package. The business profile on `/settings` reads and updates business name, contact phone, contact email and address through `/api/business-profile`; tax and GST settings are not configured.

The hospital menu is expected to follow a fixed weekly schedule by weekday. When dishes are available for a corresponding weekday, the same dishes should appear in both the mess menu and public menu. The actual weekly schedule will be supplied later; this requirement documents the intended relationship and does not populate or publish a schedule.

## Permissions and dependencies
Public menu is open. Dashboard and operations routes use server-authenticated sessions; navigation filtering improves discoverability, while server APIs enforce permissions. Super Admin has full access; other users receive only explicitly assigned grants.

## Mock behavior and print/export
The public menu, dashboard summaries, report summaries and payment balances read PostgreSQL data. Errors are surfaced and do not fall back to browser demos. The dashboard/report APIs are not date-range analytics or reconciled statements. Public menu is responsive; no customer checkout, print or export flow is implemented.

## Backend integration contract needs
Weekly menu editing, publishing and public reads use `/api/dishes`, `/api/menu/weekly` and `/api/menu/public`; the staff editor is documented in [weekly-menu.md](weekly-menu.md). The third-party provider link or menu synchronization contract remains to be agreed. Individual mess-order ingestion is documented separately in [individual-orders.md](individual-orders.md).

## Unresolved client questions
Pending client confirmation: actual weekly menu; mapping of dishes to meal slots; what counts as available; holiday and substitution handling; who can publish and when; whether unpublished or unavailable dishes are hidden publicly; public price visibility; third-party ordering provider and handoff (deep link, embedded widget or menu sync).
