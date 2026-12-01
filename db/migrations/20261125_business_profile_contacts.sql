BEGIN;
ALTER TABLE dinex_business_profile ADD COLUMN IF NOT EXISTS contact_phone text NOT NULL DEFAULT '';
ALTER TABLE dinex_business_profile ADD COLUMN IF NOT EXISTS contact_email text NOT NULL DEFAULT '';
ALTER TABLE dinex_business_profile ADD COLUMN IF NOT EXISTS business_address text NOT NULL DEFAULT '';
COMMIT;
