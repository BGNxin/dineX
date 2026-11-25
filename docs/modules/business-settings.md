# Business Settings

## Current capabilities

`/settings` reads and updates a single PostgreSQL business profile row. Persisted fields are business name, contact phone, contact email, business address, tax registration ID and invoice tax note. The page previews saved identity/contact information and reports loading, validation, save and retry states.

## API, persistence and permissions

- `GET /api/business-profile`: `settings.view`.
- `PATCH /api/business-profile`: same-origin request and `settings.update`; validates field lengths/email/registration identifier and updates the profile atomically in one statement.
- Table: `dinex_business_profile`. Additive migrations: `db/migrations/20261125_business_profile_contacts.sql` and `db/migrations/20261125_catering_commercial_workflow.sql`.

No secrets are entered in the UI. Contact fields are descriptive profile data and do not affect invoices or financial calculations.

## Limitations

Tax registration ID and invoice tax note are descriptive fields only; they do not configure a rate or calculate tax. Logo upload, invoice templates/footer rendering, payment-provider setup, business hours, centres and other operational policies are not persisted by this screen. Tax behavior requires accountant/client policy and remains manual in billing.
