# Public Menu and Staff Dashboard

## Purpose and users
The public menu lets unsigned visitors see the current five-slot menu. The dashboard is the operational workspace for staff roles (staff, manager, admin and super admin).

## Screens and journeys
- `/`: public menu with Tea, Breakfast, Lunch, Evening Tea and Dinner, current demo prices and special.
- `/login`: demo-only staff profile selector, then `/dashboard`.
- `/dashboard`: operational summary and links to modules. Staff visibility follows existing role filters.
- Any other route while signed out shows a staff sign-in gate.

## Data, states and validation
Menu and dashboard read from shared frontend demo state. Seed data is deterministic for hydration. Staff session is only a local preview flag; no password, identity verification or authorization boundary exists. Menu slot keys: `tea`, `breakfast`, `lunch`, `eveningTea`, `dinner`. No cart, customer login, customer order history or customer records are maintained by DINEX. Third-party online ordering/customer management is out of scope; provider and integration URL are pending confirmation.

## Permissions and dependencies
Public menu is open. Dashboard and operations routes require a demo staff selection. User roles and permissions remain under Staff Users & Permissions. This frontend gate is not security; the backend must enforce sessions and role permissions.

## Mock behavior and print/export
Changes use browser-local demo state and do not synchronize between users. Public menu is responsive; no customer checkout, print or export flow is implemented.

## Backend integration contract needs
Provide staff authentication/session and authorization; public menu read endpoint with date/availability/prices; agreed third-party provider link or menu synchronization contract; replace local demo store with API-backed access.

## Unresolved client questions
Confirm third-party ordering provider and handoff (deep link, embedded widget or menu sync), menu publication authority and public price visibility.
