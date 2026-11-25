BEGIN;

CREATE TABLE IF NOT EXISTS dinex_cashbook_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 100),
  account_type text NOT NULL CHECK (account_type IN ('cash','bank')),
  bank_name text,
  account_suffix text CHECK (account_suffix IS NULL OR account_suffix ~ '^[0-9]{2,8}$'),
  opening_balance numeric(12,2) NOT NULL DEFAULT 0 CHECK (opening_balance >= 0),
  opening_direction text NOT NULL DEFAULT 'in' CHECK (opening_direction IN ('in','out')),
  opening_date date NOT NULL DEFAULT CURRENT_DATE,
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((account_type='bank' AND bank_name IS NOT NULL) OR (account_type='cash' AND bank_name IS NULL AND account_suffix IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS dinex_cashbook_accounts_name_idx ON dinex_cashbook_accounts(lower(trim(name)));
CREATE TABLE IF NOT EXISTS dinex_cashbook_account_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES dinex_cashbook_accounts(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('created','updated','deactivated','reactivated')),
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dinex_cashbook_account_events_idx ON dinex_cashbook_account_events(account_id,created_at DESC);

ALTER TABLE dinex_cashbook_entries ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES dinex_cashbook_accounts(id) ON DELETE RESTRICT;
ALTER TABLE dinex_hospital_payments ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES dinex_cashbook_accounts(id) ON DELETE RESTRICT;
ALTER TABLE dinex_supplier_payments ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES dinex_cashbook_accounts(id) ON DELETE RESTRICT;
ALTER TABLE dinex_individual_payments ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES dinex_cashbook_accounts(id) ON DELETE RESTRICT;
ALTER TABLE dinex_expenses ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES dinex_cashbook_accounts(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS dinex_cashbook_entries_account_date_idx ON dinex_cashbook_entries(account_id,occurred_on DESC);
CREATE INDEX IF NOT EXISTS dinex_hospital_payments_account_idx ON dinex_hospital_payments(account_id,created_at DESC);
CREATE INDEX IF NOT EXISTS dinex_supplier_payments_account_idx ON dinex_supplier_payments(account_id,created_at DESC);
CREATE INDEX IF NOT EXISTS dinex_individual_payments_account_idx ON dinex_individual_payments(account_id,created_at DESC);
CREATE INDEX IF NOT EXISTS dinex_expenses_account_date_idx ON dinex_expenses(account_id,incurred_on DESC);

CREATE TABLE IF NOT EXISTS dinex_cashbook_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_number bigserial UNIQUE NOT NULL,
  from_account_id uuid NOT NULL REFERENCES dinex_cashbook_accounts(id) ON DELETE RESTRICT,
  to_account_id uuid NOT NULL REFERENCES dinex_cashbook_accounts(id) ON DELETE RESTRICT,
  transfer_type text NOT NULL CHECK (transfer_type IN ('transfer','deposit','withdrawal')),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  occurred_on date NOT NULL,
  reference text,
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 3 AND 500),
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  idempotency_key text NOT NULL UNIQUE,
  request_hash text NOT NULL,
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_account_id <> to_account_id)
);
CREATE INDEX IF NOT EXISTS dinex_cashbook_transfers_date_idx ON dinex_cashbook_transfers(occurred_on DESC,transfer_number DESC);
CREATE INDEX IF NOT EXISTS dinex_cashbook_transfers_from_date_idx ON dinex_cashbook_transfers(from_account_id,occurred_on DESC);
CREATE INDEX IF NOT EXISTS dinex_cashbook_transfers_to_date_idx ON dinex_cashbook_transfers(to_account_id,occurred_on DESC);
CREATE TABLE IF NOT EXISTS dinex_cashbook_transfer_reversals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL UNIQUE REFERENCES dinex_cashbook_transfers(id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL REFERENCES dinex_users(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dinex_cashbook_transfer_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES dinex_cashbook_transfers(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('posted','reversed')),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dinex_cashbook_transfer_events_idx ON dinex_cashbook_transfer_events(transfer_id,created_at);

COMMIT;
