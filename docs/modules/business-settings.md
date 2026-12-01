# Business Settings

## Current capabilities

`/settings` reads and updates a single PostgreSQL business profile row. Persisted fields include business identity/contact, GST registration status/GSTIN, supplier state, default SAC reference, default quote-validity days, default payment-due days, MSME classification and Udyam registration number. The page previews saved profile details and reports loading, validation, save and retry states. Taxable catering quotes require a regular GST profile with a format/state-matched GSTIN; this configuration does not select a rate or legal classification.

## API, persistence and permissions

- `GET /api/business-profile`: `settings.view`.
- `PATCH /api/business-profile`: same-origin request and `settings.update`; validates field lengths/email/registration identifier and updates the profile atomically in one statement.
- Table: `dinex_business_profile`. Additive migrations: `db/migrations/20261125_business_profile_contacts.sql`, `db/migrations/20261125_catering_commercial_workflow.sql` and `db/migrations/20261201_catering_terms_tax_refunds_routing.sql`.

No secrets are entered in the UI. Contact fields are descriptive profile data and do not affect invoices or financial calculations.

## Limitations

The system validates manually supplied GST rates/amounts and place-of-supply components for catering but does not recommend a classification, SAC or rate, calculate a legal tax decision, submit e-invoices or file returns. Configured quote expiry/payment terms are defaults and remain editable per transaction where supported. For configured registered micro/small suppliers, catering invoices require a recorded acceptance/deemed-acceptance date and the due date cannot exceed 45 days from that date. Confirm MSME status, acceptance date, supply classification and applicable legal treatment with the accountant. Logo upload, invoice templates/footer rendering, payment-provider setup, business hours and unrelated operational policies are not persisted by this screen.
