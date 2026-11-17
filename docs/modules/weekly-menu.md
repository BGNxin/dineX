# Weekly Menu Scheduling

## Purpose

Store recurring weekday menu entries for the five DINEX meal slots and provide a public read endpoint. Staff and public menu reads use the same weekly schedule and dish records. The actual client menu has not been supplied; a clearly labeled local-only draft can be seeded for development, and it remains unpublished unless staff explicitly publishes it.

## API and permissions

- `GET/POST /api/dishes`: `menu.view` / `menu.edit`, with search and pagination.
- `POST /api/dishes/import`: validates a CSV preview or transactionally imports/updates by normalized dish name; CSV columns are `name`, `local_name`, `category`, `unit_rate`.
- `GET /api/export/dishes` and `GET /api/export/menus`: permission-checked CSV exports.
- `PATCH/DELETE /api/dishes/:id`: `menu.edit`; deletion deactivates the dish rather than removing historical references.
- `GET/POST /api/menu/weekly`: `menu.view` / `menu.edit`; drafts are keyed by Monday week start.
- `PATCH /api/menu/weekly/:id`: `menu.edit`, requires a reason; only draft schedules can be edited.
- `POST /api/menu/weekly/:id/publish`: `menu.publish`; publishes the draft and supersedes the previous published version for the same week transactionally.
- `GET /api/menu/public?date=YYYY-MM-DD`: public, read-only; returns published entries marked available for that date's weekday.

## Data and rules

`dinex_dishes` stores canonical dish identity, local-language name, category, optional reference unit rate and active status. `dinex_weekly_menus` is versioned by week and has draft/published/superseded states. `dinex_weekly_menu_items` stores weekday (Monday=1 through Sunday=7), meal slot, dish, explicit availability, an optional price override and an optional special-of-the-day marker. At most one dish can be marked special per weekday in a weekly schedule; the database enforces this as well as the API. Publication history is retained in `dinex_weekly_menu_events`.

The public endpoint returns only the published schedule for the requested week and only entries marked available whose dish remains active, including the special marker. The public home page highlights the marked dish with a distinct label and background. The menu date control spans the card width and initializes from the browser's local calendar date. An empty result means there is no published available menu for that date. Availability is manually scheduled; inventory is not consulted. Menu prices are nullable and are not an invoice or checkout price promise.

## Persistence and limitations

The dish and weekly-menu screens now read/write PostgreSQL APIs. CSV upload has a no-write validation/duplicate preview followed by a transactional upsert that keeps an existing dish ID. Weekly entries store dish IDs and publication remains immutable/versioned. The public home menu reads `GET /api/menu/public`; online checkout remains external. Tests cover dish import/deduplication, draft publication and public date reads. The guarded local demo seed supplies clearly named sample dishes, hospitals, a published menu, hospital/individual orders, explicit sample invoices and payment allocations, suppliers, purchases and expenses. Its zero tax inputs are fixture values, not a tax policy.

No provider synchronization or ordering checkout is implemented. Online customer accounts and checkout remain third-party owned. Dish rates are informational; hospital contractual rates and tax policy are separate and unresolved.

## Pending client decisions

The actual menu; weekday/slot mapping; holiday, substitution and stock-out behavior; who may publish and publication timing; public price display; whether an unpublished menu falls back to any prior schedule; and the selected online provider's menu synchronization/deep-link contract.
