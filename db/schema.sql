CREATE TABLE IF NOT EXISTS dinex_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL,
  display_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('superadmin','admin','manager','staff')),
  password_hash text NOT NULL,
  auth_version integer NOT NULL DEFAULT 1,
  active boolean NOT NULL DEFAULT true,
  permissions text[] NOT NULL DEFAULT '{}',
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dinex_users_username_lowercase CHECK (username = lower(username)),
  CONSTRAINT dinex_users_username_unique UNIQUE(username)
);
CREATE TABLE IF NOT EXISTS dinex_sessions (
  token_hash char(64) PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES dinex_users(id) ON DELETE CASCADE,
  auth_version integer NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dinex_sessions_user_id_idx ON dinex_sessions(user_id);
CREATE INDEX IF NOT EXISTS dinex_sessions_expiry_idx ON dinex_sessions(expires_at);

CREATE TABLE IF NOT EXISTS dinex_business_profile (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  business_name text NOT NULL CHECK (length(trim(business_name)) BETWEEN 1 AND 120),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO dinex_business_profile(id,business_name)
VALUES (1, COALESCE(NULLIF(current_setting('dinex.business_name', true), ''), 'DINEX'))
ON CONFLICT (id) DO NOTHING;

ALTER TABLE dinex_users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
WITH existing_grants AS (
  SELECT u.id,
    unnest(u.permissions || CASE u.role
      WHEN 'admin' THEN ARRAY['users.view','users.create','users.update','users.delete','roles.manage','account.password_change']::text[]
      WHEN 'manager' THEN ARRAY['users.view','users.update','account.password_change']::text[]
      ELSE '{}'::text[] END) AS old_grant,
    u.role
  FROM dinex_users u
), mapped AS (
  SELECT id, role, CASE old_grant
    WHEN 'orders.view' THEN 'orders.view'
    WHEN 'orders.create' THEN 'orders.create'
    WHEN 'orders.update' THEN 'orders.update'
    WHEN 'orders.cancel' THEN 'orders.cancel'
    WHEN 'billing.create' THEN 'billing.create'
    WHEN 'billing.credit_note' THEN 'billing.credit_note'
    WHEN 'payments.record' THEN 'payments.record'
    WHEN 'payments.reverse' THEN 'payments.reverse'
    WHEN 'menu.view' THEN 'menu.view'
    WHEN 'menu.edit' THEN 'menu.edit'
    WHEN 'reports.view' THEN 'reports.view'
    WHEN 'users.view' THEN 'users.view'
    WHEN 'users.create' THEN 'users.create'
    WHEN 'users.update' THEN 'users.update'
    WHEN 'users.delete' THEN 'users.delete'
    WHEN 'roles.manage' THEN 'roles.manage'
    WHEN 'account.password_change' THEN 'account.password_change'
    WHEN 'customers.view' THEN 'customers.view'
    WHEN 'customers.create' THEN 'customers.create'
    WHEN 'billing.view' THEN 'billing.view'
    WHEN 'payments.view' THEN 'payments.view'
    WHEN 'kitchen.view' THEN 'kitchen.view'
    WHEN 'kitchen.update' THEN 'kitchen.update'
    WHEN 'dashboard.view' THEN 'dashboard.view'
    WHEN 'hospitals.view' THEN 'hospitals.view'
    WHEN 'catering.view' THEN 'catering.view'
    WHEN 'cashbook.view' THEN 'cashbook.view'
    WHEN 'cashbook.create' THEN 'cashbook.create'
    WHEN 'cashbook.update' THEN 'cashbook.update'
    WHEN 'settings.view' THEN 'settings.view'
    WHEN 'settings.update' THEN 'settings.update'
    WHEN 'suppliers.view' THEN 'suppliers.view'
    WHEN 'purchases.view' THEN 'purchases.view'
    WHEN 'inventory.view' THEN 'inventory.view'
    WHEN 'reports.export' THEN 'reports.export'
    ELSE NULL END AS grant
  FROM existing_grants
  UNION ALL
  SELECT id, role, 'customers.view' FROM existing_grants WHERE old_grant='orders.view'
  UNION ALL
  SELECT id, role, 'kitchen.view' FROM existing_grants WHERE old_grant='orders.update'
  UNION ALL
  SELECT id, role, 'kitchen.update' FROM existing_grants WHERE old_grant='orders.update'
  UNION ALL
  SELECT id, role, 'billing.view' FROM existing_grants WHERE old_grant='billing.create'
  UNION ALL
  SELECT id, role, 'payments.view' FROM existing_grants WHERE old_grant IN ('payments.record','payments.reverse')
  UNION ALL
  SELECT id, role, 'menu.view' FROM existing_grants WHERE old_grant='menu.edit'
  UNION ALL
  SELECT id, role, 'cashbook.view' FROM existing_grants WHERE old_grant='cashbook.edit'
  UNION ALL
  SELECT id, role, 'cashbook.create' FROM existing_grants WHERE old_grant='cashbook.edit'
  UNION ALL
  SELECT id, role, 'cashbook.update' FROM existing_grants WHERE old_grant='cashbook.edit'
)
UPDATE dinex_users u SET permissions=COALESCE((SELECT array_agg(DISTINCT mapped.grant ORDER BY mapped.grant)
  FROM mapped WHERE mapped.id=u.id AND mapped.grant IS NOT NULL), '{}'::text[]);

CREATE TABLE IF NOT EXISTS dinex_mess_customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL CHECK (length(display_name) BETWEEN 2 AND 120),
  phone text,
  provider text,
  provider_customer_ref text,
  possible_duplicate_of uuid REFERENCES dinex_mess_customers(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((provider IS NULL) = (provider_customer_ref IS NULL)),
  UNIQUE (provider, provider_customer_ref)
);
ALTER TABLE dinex_mess_customers ADD COLUMN IF NOT EXISTS possible_duplicate_of uuid REFERENCES dinex_mess_customers(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS dinex_mess_customers_name_idx ON dinex_mess_customers(display_name);
CREATE INDEX IF NOT EXISTS dinex_mess_customers_phone_idx ON dinex_mess_customers(phone) WHERE phone IS NOT NULL AND phone <> '';

CREATE TABLE IF NOT EXISTS dinex_individual_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE,
  customer_id uuid NOT NULL REFERENCES dinex_mess_customers(id),
  customer_name_snapshot text NOT NULL,
  customer_phone_snapshot text,
  source text NOT NULL CHECK (source IN ('staff','provider')),
  provider text,
  provider_order_id text,
  provider_customer_ref text,
  service_date date NOT NULL,
  meal_slot text NOT NULL CHECK (meal_slot IN ('tea','breakfast','lunch','eveningTea','dinner')),
  status text NOT NULL DEFAULT 'Accepted' CHECK (status IN ('New','Accepted','Preparing','Ready','Dispatched','Delivered','Rejected','Cancelled')),
  subtotal numeric(12,2) NOT NULL CHECK (subtotal > 0),
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((source = 'provider') = (provider IS NOT NULL AND provider_order_id IS NOT NULL)),
  CHECK ((source = 'provider') = (provider_customer_ref IS NOT NULL))
);
ALTER TABLE dinex_individual_orders DROP CONSTRAINT IF EXISTS dinex_individual_orders_status_check;
ALTER TABLE dinex_individual_orders ADD CONSTRAINT dinex_individual_orders_status_check CHECK (status IN ('New','Accepted','Preparing','Ready','Dispatched','Delivered','Rejected','Cancelled'));
ALTER TABLE dinex_individual_orders ADD COLUMN IF NOT EXISTS archived_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS dinex_individual_orders_provider_key
  ON dinex_individual_orders(provider, provider_order_id) WHERE source = 'provider';
CREATE INDEX IF NOT EXISTS dinex_individual_orders_queue_idx
  ON dinex_individual_orders(service_date, status, created_at DESC);
CREATE INDEX IF NOT EXISTS dinex_individual_orders_customer_idx
  ON dinex_individual_orders(customer_id, service_date DESC);

CREATE TABLE IF NOT EXISTS dinex_individual_order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES dinex_individual_orders(id) ON DELETE CASCADE,
  dish_id text,
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 120),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_rate numeric(12,2) NOT NULL CHECK (unit_rate > 0),
  line_total numeric(12,2) NOT NULL CHECK (line_total > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dinex_individual_order_lines_order_idx ON dinex_individual_order_lines(order_id);
CREATE TABLE IF NOT EXISTS dinex_individual_order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES dinex_individual_orders(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  source text NOT NULL CHECK (source IN ('staff','provider')),
  event_type text NOT NULL DEFAULT 'status' CHECK (event_type IN ('created','status','corrected','cancelled')),
  reason text,
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE dinex_individual_order_status_history ADD COLUMN IF NOT EXISTS event_type text NOT NULL DEFAULT 'status';
ALTER TABLE dinex_individual_order_status_history ADD COLUMN IF NOT EXISTS reason text;
ALTER TABLE dinex_individual_order_status_history ADD COLUMN IF NOT EXISTS changes jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE dinex_individual_order_status_history DROP CONSTRAINT IF EXISTS dinex_individual_order_status_history_event_type_check;
ALTER TABLE dinex_individual_order_status_history ADD CONSTRAINT dinex_individual_order_status_history_event_type_check CHECK (event_type IN ('created','status','corrected','cancelled','archived','restored'));
CREATE INDEX IF NOT EXISTS dinex_individual_order_status_history_idx ON dinex_individual_order_status_history(order_id,created_at);

CREATE TABLE IF NOT EXISTS dinex_individual_order_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE,
  order_id uuid NOT NULL UNIQUE REFERENCES dinex_individual_orders(id),
  subtotal numeric(12,2) NOT NULL CHECK (subtotal > 0),
  discount_amount numeric(12,2) NOT NULL CHECK (discount_amount >= 0),
  tax_rate numeric(5,2) NOT NULL CHECK (tax_rate >= 0 AND tax_rate <= 100),
  tax_amount numeric(12,2) NOT NULL CHECK (tax_amount >= 0),
  total numeric(12,2) NOT NULL CHECK (total > 0),
  amount_paid numeric(12,2) NOT NULL CHECK (amount_paid >= 0 AND amount_paid <= total),
  payment_method text NOT NULL CHECK (payment_method IN ('cash','upi','bank','credit')),
  created_by uuid NOT NULL REFERENCES dinex_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE dinex_individual_order_invoices ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'issued';
ALTER TABLE dinex_individual_order_invoices DROP CONSTRAINT IF EXISTS dinex_individual_order_invoices_status_check;
ALTER TABLE dinex_individual_order_invoices ADD CONSTRAINT dinex_individual_order_invoices_status_check CHECK (status IN ('issued'));

CREATE TABLE IF NOT EXISTS dinex_individual_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_number bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash','upi','bank','other')),
  source text NOT NULL DEFAULT 'staff' CHECK (source IN ('staff','legacy')),
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  reference text,
  note text,
  idempotency_key text NOT NULL UNIQUE,
  request_hash text,
  posted_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE dinex_individual_payments ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'posted';
ALTER TABLE dinex_individual_payments ADD COLUMN IF NOT EXISTS request_hash text;
ALTER TABLE dinex_individual_payments DROP CONSTRAINT IF EXISTS dinex_individual_payments_status_check;
ALTER TABLE dinex_individual_payments ADD CONSTRAINT dinex_individual_payments_status_check CHECK (status IN ('posted','reversed'));
CREATE INDEX IF NOT EXISTS dinex_individual_payments_created_idx ON dinex_individual_payments(created_at DESC);

CREATE TABLE IF NOT EXISTS dinex_individual_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES dinex_individual_payments(id),
  invoice_id uuid NOT NULL REFERENCES dinex_individual_order_invoices(id),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(payment_id, invoice_id)
);
CREATE INDEX IF NOT EXISTS dinex_individual_payment_allocations_invoice_idx ON dinex_individual_payment_allocations(invoice_id);

CREATE TABLE IF NOT EXISTS dinex_individual_payment_reversals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL UNIQUE REFERENCES dinex_individual_payments(id),
  actor_user_id uuid NOT NULL REFERENCES dinex_users(id),
  reason text NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dinex_individual_invoice_credit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  credit_note_number bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE,
  invoice_id uuid NOT NULL REFERENCES dinex_individual_order_invoices(id),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  idempotency_key text NOT NULL UNIQUE,
  request_hash text NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES dinex_users(id),
  reason text NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE dinex_individual_invoice_credit_notes ADD COLUMN IF NOT EXISTS request_hash text;
CREATE INDEX IF NOT EXISTS dinex_individual_invoice_credit_notes_invoice_idx ON dinex_individual_invoice_credit_notes(invoice_id);

-- Preserve the earlier development implementation's amount-paid entries as actual payment/allocation records.
INSERT INTO dinex_individual_payments(amount,method,source,note,idempotency_key,posted_by,created_at)
SELECT i.amount_paid,
  CASE WHEN i.payment_method IN ('cash','upi','bank') THEN i.payment_method ELSE 'other' END,
  'legacy',
  CASE WHEN i.payment_method IN ('cash','upi','bank') THEN 'Migrated from legacy invoice amount_paid.' ELSE 'Migrated legacy amount_paid; original method was credit.' END,
  'legacy-invoice:' || i.id::text,
  i.created_by,
  i.created_at
FROM dinex_individual_order_invoices i
WHERE i.amount_paid > 0
  AND NOT EXISTS (SELECT 1 FROM dinex_individual_payments p WHERE p.idempotency_key='legacy-invoice:' || i.id::text);

INSERT INTO dinex_individual_payment_allocations(payment_id,invoice_id,amount,created_at)
SELECT p.id, i.id, i.amount_paid, i.created_at
FROM dinex_individual_order_invoices i
JOIN dinex_individual_payments p ON p.idempotency_key='legacy-invoice:' || i.id::text
WHERE i.amount_paid > 0
  AND NOT EXISTS (SELECT 1 FROM dinex_individual_payment_allocations a WHERE a.payment_id=p.id AND a.invoice_id=i.id);

COMMENT ON COLUMN dinex_individual_order_invoices.amount_paid IS 'Deprecated legacy value. Do not read or write; balances are derived from payment allocations.';
COMMENT ON COLUMN dinex_individual_order_invoices.payment_method IS 'Deprecated legacy value. Do not read or write; payment methods belong to payment records.';
