CREATE OR REPLACE FUNCTION dinex_normalize_mess_customer_phone(raw_phone text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT CASE
    WHEN raw_phone IS NULL OR btrim(raw_phone) = '' THEN NULL
    WHEN left(btrim(raw_phone), 1) = '+' AND length(regexp_replace(raw_phone, '[^0-9]', '', 'g')) BETWEEN 7 AND 15 THEN '+' || regexp_replace(raw_phone, '[^0-9]', '', 'g')
    WHEN length(regexp_replace(raw_phone, '[^0-9]', '', 'g')) = 10 THEN '+91' || regexp_replace(raw_phone, '[^0-9]', '', 'g')
    WHEN length(regexp_replace(raw_phone, '[^0-9]', '', 'g')) = 11 AND left(regexp_replace(raw_phone, '[^0-9]', '', 'g'), 1) = '0'
      THEN '+91' || substr(regexp_replace(raw_phone, '[^0-9]', '', 'g'), 2)
    WHEN length(regexp_replace(raw_phone, '[^0-9]', '', 'g')) = 12 AND left(regexp_replace(raw_phone, '[^0-9]', '', 'g'), 2) = '91'
      THEN '+' || regexp_replace(raw_phone, '[^0-9]', '', 'g')
    ELSE NULL
  END;
$$;

ALTER TABLE dinex_mess_customers
  ADD COLUMN IF NOT EXISTS phone_normalized text GENERATED ALWAYS AS (dinex_normalize_mess_customer_phone(phone)) STORED;

CREATE UNIQUE INDEX IF NOT EXISTS dinex_mess_customers_phone_normalized_uidx
  ON dinex_mess_customers(phone_normalized) WHERE phone_normalized IS NOT NULL;

CREATE INDEX IF NOT EXISTS dinex_mess_customers_name_prefix_idx
  ON dinex_mess_customers(lower(display_name) text_pattern_ops);

CREATE INDEX IF NOT EXISTS dinex_mess_customers_phone_prefix_idx
  ON dinex_mess_customers(phone_normalized text_pattern_ops) WHERE phone_normalized IS NOT NULL;
