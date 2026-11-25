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

-- Hospital operations, recurring menu publication and procurement use the same PostgreSQL source of truth.
CREATE TABLE IF NOT EXISTS dinex_hospitals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 160),
  contact text NOT NULL DEFAULT '',
  location text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS dinex_hospitals_name_active_idx ON dinex_hospitals(lower(trim(name))) WHERE active;

CREATE TABLE IF NOT EXISTS dinex_dishes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  local_name text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT '',
  unit_rate numeric(12,2) CHECK (unit_rate IS NULL OR unit_rate >= 0),
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name)
);

CREATE TABLE IF NOT EXISTS dinex_weekly_menus (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start date NOT NULL CHECK (extract(isodow FROM week_start)=1),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','superseded')),
  published_at timestamptz,
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  published_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status<>'published' OR (published_at IS NOT NULL AND published_by IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS dinex_weekly_menus_published_week_idx ON dinex_weekly_menus(week_start) WHERE status='published';
CREATE TABLE IF NOT EXISTS dinex_weekly_menu_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  weekly_menu_id uuid NOT NULL REFERENCES dinex_weekly_menus(id) ON DELETE CASCADE,
  weekday smallint NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  meal_slot text NOT NULL CHECK (meal_slot IN ('tea','breakfast','lunch','eveningTea','dinner')),
  dish_id uuid NOT NULL REFERENCES dinex_dishes(id) ON DELETE RESTRICT,
  available boolean NOT NULL DEFAULT true,
  price_override numeric(12,2) CHECK (price_override IS NULL OR price_override >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (weekly_menu_id,weekday,meal_slot,dish_id)
);
ALTER TABLE dinex_weekly_menu_items ADD COLUMN IF NOT EXISTS is_special boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS dinex_weekly_menu_items_one_special_per_day_idx
  ON dinex_weekly_menu_items(weekly_menu_id,weekday) WHERE is_special;
CREATE INDEX IF NOT EXISTS dinex_weekly_menu_items_day_idx ON dinex_weekly_menu_items(weekly_menu_id,weekday,meal_slot);
CREATE TABLE IF NOT EXISTS dinex_weekly_menu_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  weekly_menu_id uuid NOT NULL REFERENCES dinex_weekly_menus(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('created','updated','published','superseded')),
  reason text NOT NULL,
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dinex_weekly_menu_events_idx ON dinex_weekly_menu_events(weekly_menu_id,created_at);

CREATE TABLE IF NOT EXISTS dinex_hospital_service_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hospital_id uuid NOT NULL REFERENCES dinex_hospitals(id) ON DELETE RESTRICT,
  service_date date NOT NULL,
  meal_slot text NOT NULL CHECK (meal_slot IN ('tea','breakfast','lunch','eveningTea','dinner')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','confirmed','fulfilled','cancelled')),
  note text NOT NULL DEFAULT '',
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  confirmed_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  confirmed_at timestamptz,
  fulfilled_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  fulfilled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hospital_id,service_date,meal_slot),
  CONSTRAINT dinex_hospital_service_orders_confirmed_metadata_check CHECK (status<>'confirmed' OR (confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL)),
  CONSTRAINT dinex_hospital_service_orders_fulfilled_metadata_check CHECK (status<>'fulfilled' OR (fulfilled_at IS NOT NULL AND fulfilled_by IS NOT NULL))
);
-- Forward-compatible additions for databases created before fulfilment tracking.
ALTER TABLE dinex_hospital_service_orders ADD COLUMN IF NOT EXISTS fulfilled_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL;
ALTER TABLE dinex_hospital_service_orders ADD COLUMN IF NOT EXISTS fulfilled_at timestamptz;
ALTER TABLE dinex_hospital_service_orders DROP CONSTRAINT IF EXISTS dinex_hospital_service_orders_status_check;
ALTER TABLE dinex_hospital_service_orders ADD CONSTRAINT dinex_hospital_service_orders_status_check CHECK (status IN ('draft','confirmed','fulfilled','cancelled'));
ALTER TABLE dinex_hospital_service_orders DROP CONSTRAINT IF EXISTS dinex_hospital_service_orders_fulfilled_metadata_check;
ALTER TABLE dinex_hospital_service_orders ADD CONSTRAINT dinex_hospital_service_orders_fulfilled_metadata_check CHECK (status<>'fulfilled' OR (fulfilled_at IS NOT NULL AND fulfilled_by IS NOT NULL));
CREATE TABLE IF NOT EXISTS dinex_hospital_service_order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES dinex_hospital_service_orders(id) ON DELETE CASCADE,
  dish_id uuid REFERENCES dinex_dishes(id) ON DELETE SET NULL,
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 120),
  requested_quantity integer NOT NULL CHECK (requested_quantity > 0),
  confirmed_quantity integer CHECK (confirmed_quantity IS NULL OR confirmed_quantity >= 0),
  fulfilled_quantity integer CHECK (fulfilled_quantity IS NULL OR fulfilled_quantity >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE dinex_hospital_service_order_lines ADD COLUMN IF NOT EXISTS fulfilled_quantity integer CHECK (fulfilled_quantity IS NULL OR fulfilled_quantity >= 0);
CREATE INDEX IF NOT EXISTS dinex_hospital_service_orders_date_idx ON dinex_hospital_service_orders(service_date,hospital_id,meal_slot);
CREATE TABLE IF NOT EXISTS dinex_hospital_order_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES dinex_hospital_service_orders(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN ('created','corrected','confirmed','fulfilled','cancelled')),
  reason text NOT NULL,
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE dinex_hospital_order_events DROP CONSTRAINT IF EXISTS dinex_hospital_order_events_event_type_check;
ALTER TABLE dinex_hospital_order_events ADD CONSTRAINT dinex_hospital_order_events_event_type_check CHECK (event_type IN ('created','corrected','confirmed','fulfilled','cancelled'));
CREATE INDEX IF NOT EXISTS dinex_hospital_order_events_idx ON dinex_hospital_order_events(order_id,created_at);

-- Hospital kitchen assignment and quantity milestones. Individual mess orders
-- remain on their centre-neutral shared queue.
CREATE TABLE IF NOT EXISTS dinex_kitchen_centres (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 100),
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS dinex_kitchen_centres_name_idx ON dinex_kitchen_centres(lower(trim(name)));
CREATE TABLE IF NOT EXISTS dinex_kitchen_centre_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  centre_id uuid NOT NULL REFERENCES dinex_kitchen_centres(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('created','updated','deactivated','reactivated')),
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dinex_kitchen_centre_events_idx ON dinex_kitchen_centre_events(centre_id,created_at DESC);

CREATE TABLE IF NOT EXISTS dinex_hospital_kitchen_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_line_id uuid NOT NULL REFERENCES dinex_hospital_service_order_lines(id) ON DELETE RESTRICT,
  centre_id uuid NOT NULL REFERENCES dinex_kitchen_centres(id) ON DELETE RESTRICT,
  assigned_quantity integer NOT NULL CHECK (assigned_quantity > 0),
  prepared_quantity integer CHECK (prepared_quantity IS NULL OR (prepared_quantity >= 0 AND prepared_quantity <= assigned_quantity)),
  dispatched_quantity integer CHECK (dispatched_quantity IS NULL OR (dispatched_quantity >= 0 AND prepared_quantity IS NOT NULL AND dispatched_quantity <= prepared_quantity)),
  accepted_quantity integer CHECK (accepted_quantity IS NULL OR (accepted_quantity >= 0 AND dispatched_quantity IS NOT NULL AND accepted_quantity <= dispatched_quantity)),
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS dinex_hospital_kitchen_allocations_active_idx ON dinex_hospital_kitchen_allocations(order_line_id,centre_id) WHERE active;
CREATE INDEX IF NOT EXISTS dinex_hospital_kitchen_allocations_centre_idx ON dinex_hospital_kitchen_allocations(centre_id,active,updated_at DESC);
CREATE TABLE IF NOT EXISTS dinex_hospital_kitchen_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES dinex_hospital_service_orders(id) ON DELETE RESTRICT,
  order_line_id uuid REFERENCES dinex_hospital_service_order_lines(id) ON DELETE RESTRICT,
  allocation_id uuid REFERENCES dinex_hospital_kitchen_allocations(id) ON DELETE RESTRICT,
  centre_id uuid REFERENCES dinex_kitchen_centres(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('assigned','prepared','dispatched','accepted','cancelled')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dinex_hospital_kitchen_events_order_idx ON dinex_hospital_kitchen_events(order_id,created_at DESC);
CREATE INDEX IF NOT EXISTS dinex_hospital_kitchen_events_allocation_idx ON dinex_hospital_kitchen_events(allocation_id,created_at DESC);

-- Hospital invoices snapshot quantities and rates entered by staff; order quantities and catalogue rates are never copied implicitly.
CREATE TABLE IF NOT EXISTS dinex_hospital_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE,
  hospital_id uuid NOT NULL REFERENCES dinex_hospitals(id) ON DELETE RESTRICT,
  period_start date NOT NULL,
  period_end date NOT NULL,
  subtotal numeric(12,2) NOT NULL CHECK (subtotal > 0),
  tax_rate numeric(5,2) NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  tax_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  total numeric(12,2) NOT NULL CHECK (total > 0),
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','voided')),
  idempotency_key text NOT NULL UNIQUE,
  request_hash text NOT NULL,
  created_by uuid NOT NULL REFERENCES dinex_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start)
);
CREATE INDEX IF NOT EXISTS dinex_hospital_invoices_party_period_idx ON dinex_hospital_invoices(hospital_id,period_start,period_end);
CREATE TABLE IF NOT EXISTS dinex_hospital_invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES dinex_hospital_invoices(id) ON DELETE RESTRICT,
  hospital_order_id uuid NOT NULL REFERENCES dinex_hospital_service_orders(id) ON DELETE RESTRICT,
  hospital_order_line_id uuid NOT NULL REFERENCES dinex_hospital_service_order_lines(id) ON DELETE RESTRICT,
  service_date date NOT NULL,
  meal_slot text NOT NULL CHECK (meal_slot IN ('tea','breakfast','lunch','eveningTea','dinner')),
  description text NOT NULL,
  billed_quantity integer NOT NULL CHECK (billed_quantity > 0),
  unit_rate numeric(12,2) NOT NULL CHECK (unit_rate >= 0),
  line_total numeric(12,2) NOT NULL CHECK (line_total > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(invoice_id,hospital_order_line_id),
  UNIQUE(hospital_order_line_id)
);
CREATE INDEX IF NOT EXISTS dinex_hospital_invoice_lines_order_idx ON dinex_hospital_invoice_lines(hospital_order_id);
CREATE TABLE IF NOT EXISTS dinex_hospital_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_number bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE,
  hospital_id uuid NOT NULL REFERENCES dinex_hospitals(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash','upi','bank','other')),
  reference text,
  idempotency_key text NOT NULL UNIQUE,
  request_hash text NOT NULL,
  posted_by uuid NOT NULL REFERENCES dinex_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dinex_hospital_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES dinex_hospital_payments(id) ON DELETE RESTRICT,
  invoice_id uuid NOT NULL REFERENCES dinex_hospital_invoices(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(payment_id,invoice_id)
);
CREATE INDEX IF NOT EXISTS dinex_hospital_payment_allocations_invoice_idx ON dinex_hospital_payment_allocations(invoice_id);
CREATE TABLE IF NOT EXISTS dinex_hospital_payment_reversals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL UNIQUE REFERENCES dinex_hospital_payments(id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL REFERENCES dinex_users(id),
  reason text NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dinex_suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 160),
  contact text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS dinex_suppliers_name_active_idx ON dinex_suppliers(lower(trim(name))) WHERE active;

CREATE TABLE IF NOT EXISTS dinex_supplier_purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_number bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE,
  supplier_id uuid NOT NULL REFERENCES dinex_suppliers(id) ON DELETE RESTRICT,
  purchased_on date NOT NULL,
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  subtotal numeric(12,2) NOT NULL CHECK (subtotal > 0),
  note text NOT NULL DEFAULT '',
  idempotency_key text NOT NULL UNIQUE,
  request_hash text NOT NULL,
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dinex_supplier_purchases_supplier_date_idx ON dinex_supplier_purchases(supplier_id,purchased_on DESC);
CREATE TABLE IF NOT EXISTS dinex_supplier_purchase_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES dinex_supplier_purchases(id) ON DELETE RESTRICT,
  description text NOT NULL CHECK (length(trim(description)) BETWEEN 1 AND 160),
  quantity numeric(12,3) NOT NULL CHECK (quantity > 0),
  unit text NOT NULL CHECK (length(trim(unit)) BETWEEN 1 AND 24),
  unit_rate numeric(12,2) NOT NULL CHECK (unit_rate >= 0),
  line_total numeric(12,2) NOT NULL CHECK (line_total >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dinex_supplier_purchase_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES dinex_supplier_purchases(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('posted','reversed')),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dinex_supplier_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_number bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE,
  supplier_id uuid NOT NULL REFERENCES dinex_suppliers(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash','upi','bank','other')),
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  reference text,
  note text,
  idempotency_key text NOT NULL UNIQUE,
  request_hash text NOT NULL,
  posted_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dinex_supplier_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES dinex_supplier_payments(id) ON DELETE RESTRICT,
  purchase_id uuid NOT NULL REFERENCES dinex_supplier_purchases(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(payment_id,purchase_id)
);
CREATE INDEX IF NOT EXISTS dinex_supplier_payment_allocations_purchase_idx ON dinex_supplier_payment_allocations(purchase_id);
CREATE TABLE IF NOT EXISTS dinex_supplier_payment_reversals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL UNIQUE REFERENCES dinex_supplier_payments(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dinex_supplier_purchase_reversals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL UNIQUE REFERENCES dinex_supplier_purchases(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dinex_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_number bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE,
  incurred_on date NOT NULL,
  category text NOT NULL CHECK (length(trim(category)) BETWEEN 2 AND 80),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash','upi','bank','other')),
  note text NOT NULL DEFAULT '',
  idempotency_key text NOT NULL UNIQUE,
  request_hash text NOT NULL,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS dinex_expense_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id uuid NOT NULL REFERENCES dinex_expenses(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('posted','reversed')),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dinex_expenses_date_idx ON dinex_expenses(incurred_on DESC,created_at DESC);
CREATE TABLE IF NOT EXISTS dinex_expense_reversals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id uuid NOT NULL UNIQUE REFERENCES dinex_expenses(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 5 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE dinex_users ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
WITH existing_grants AS (
  SELECT u.id,
    unnest(u.permissions) AS old_grant,
    u.role
  FROM dinex_users u
), mapped AS (
  SELECT id, role, CASE old_grant
    WHEN 'orders.view' THEN 'orders.view'
    WHEN 'orders.create' THEN 'orders.create'
    WHEN 'orders.update' THEN 'orders.update'
    WHEN 'orders.cancel' THEN 'orders.cancel'
    WHEN 'orders.delete' THEN 'orders.delete'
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
    WHEN 'customers.update' THEN 'customers.update'
    WHEN 'customers.delete' THEN 'customers.delete'
    WHEN 'billing.view' THEN 'billing.view'
    WHEN 'payments.view' THEN 'payments.view'
    WHEN 'kitchen.view' THEN 'kitchen.view'
    WHEN 'kitchen.update' THEN 'kitchen.update'
    WHEN 'dashboard.view' THEN 'dashboard.view'
    WHEN 'hospitals.view' THEN 'hospitals.view'
    WHEN 'hospitals.create' THEN 'hospitals.create'
    WHEN 'hospitals.update' THEN 'hospitals.update'
    WHEN 'hospitals.delete' THEN 'hospitals.delete'
    WHEN 'catering.view' THEN 'catering.view'
    WHEN 'catering.create' THEN 'catering.create'
    WHEN 'catering.update' THEN 'catering.update'
    WHEN 'catering.cancel' THEN 'catering.cancel'
    WHEN 'cashbook.view' THEN 'cashbook.view'
    WHEN 'cashbook.create' THEN 'cashbook.create'
    WHEN 'cashbook.update' THEN 'cashbook.update'
    WHEN 'settings.view' THEN 'settings.view'
    WHEN 'settings.update' THEN 'settings.update'
    WHEN 'suppliers.view' THEN 'suppliers.view'
    WHEN 'suppliers.create' THEN 'suppliers.create'
    WHEN 'suppliers.update' THEN 'suppliers.update'
    WHEN 'suppliers.delete' THEN 'suppliers.delete'
    WHEN 'purchases.view' THEN 'purchases.view'
    WHEN 'purchases.create' THEN 'purchases.create'
    WHEN 'purchases.update' THEN 'purchases.update'
    WHEN 'purchases.receive' THEN 'purchases.receive'
    WHEN 'inventory.view' THEN 'inventory.view'
    WHEN 'inventory.adjust' THEN 'inventory.adjust'
    WHEN 'inventory.transfer' THEN 'inventory.transfer'
    WHEN 'reports.export' THEN 'reports.export'
    WHEN 'menu.publish' THEN 'menu.publish'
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
  FROM mapped WHERE mapped.id=u.id AND mapped.grant IS NOT NULL), '{}'::text[])
WHERE u.permissions IS DISTINCT FROM COALESCE((SELECT array_agg(DISTINCT mapped.grant ORDER BY mapped.grant)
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
  customer_id uuid REFERENCES dinex_mess_customers(id) ON DELETE RESTRICT,
  reference text,
  note text,
  idempotency_key text NOT NULL UNIQUE,
  request_hash text,
  posted_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE dinex_individual_payments ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'posted';
ALTER TABLE dinex_individual_payments ADD COLUMN IF NOT EXISTS request_hash text;
ALTER TABLE dinex_individual_payments ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES dinex_mess_customers(id) ON DELETE RESTRICT;
ALTER TABLE dinex_individual_payments DROP CONSTRAINT IF EXISTS dinex_individual_payments_status_check;
ALTER TABLE dinex_individual_payments ADD CONSTRAINT dinex_individual_payments_status_check CHECK (status IN ('posted','reversed'));
CREATE INDEX IF NOT EXISTS dinex_individual_payments_created_idx ON dinex_individual_payments(created_at DESC);

CREATE TABLE IF NOT EXISTS dinex_individual_payment_allocation_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES dinex_individual_payments(id) ON DELETE RESTRICT,
  idempotency_key text NOT NULL UNIQUE,
  request_hash text NOT NULL,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dinex_individual_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id uuid NOT NULL REFERENCES dinex_individual_payments(id),
  invoice_id uuid NOT NULL REFERENCES dinex_individual_order_invoices(id),
  allocation_batch_id uuid REFERENCES dinex_individual_payment_allocation_batches(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE dinex_individual_payment_allocations DROP CONSTRAINT IF EXISTS dinex_individual_payment_allocations_payment_id_invoice_id_key;
ALTER TABLE dinex_individual_payment_allocations ADD COLUMN IF NOT EXISTS allocation_batch_id uuid REFERENCES dinex_individual_payment_allocation_batches(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS dinex_individual_payment_allocations_invoice_idx ON dinex_individual_payment_allocations(invoice_id);
CREATE INDEX IF NOT EXISTS dinex_individual_payment_allocations_payment_idx ON dinex_individual_payment_allocations(payment_id);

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

UPDATE dinex_individual_payments p SET customer_id=source.customer_id
FROM (
  SELECT a.payment_id,(array_agg(DISTINCT o.customer_id))[1] AS customer_id
  FROM dinex_individual_payment_allocations a
  JOIN dinex_individual_order_invoices i ON i.id=a.invoice_id
  JOIN dinex_individual_orders o ON o.id=i.order_id
  GROUP BY a.payment_id
  HAVING count(DISTINCT o.customer_id)=1
) source
WHERE p.id=source.payment_id AND p.customer_id IS NULL;

COMMENT ON COLUMN dinex_individual_order_invoices.amount_paid IS 'Deprecated legacy value. Do not read or write; balances are derived from payment allocations.';
COMMENT ON COLUMN dinex_individual_order_invoices.payment_method IS 'Deprecated legacy value. Do not read or write; payment methods belong to payment records.';

CREATE TABLE IF NOT EXISTS dinex_cashbook_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_number bigserial UNIQUE NOT NULL,
  direction text NOT NULL CHECK (direction IN ('in','out')),
  category text NOT NULL CHECK (length(btrim(category)) BETWEEN 2 AND 80),
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash','upi','bank','other')),
  reference text,
  note text,
  occurred_on date NOT NULL,
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  idempotency_key text NOT NULL UNIQUE,
  request_hash text NOT NULL,
  created_by uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dinex_cashbook_entry_reversals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id uuid NOT NULL UNIQUE REFERENCES dinex_cashbook_entries(id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL REFERENCES dinex_users(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS dinex_cashbook_entry_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id uuid NOT NULL REFERENCES dinex_cashbook_entries(id) ON DELETE RESTRICT,
  actor_user_id uuid REFERENCES dinex_users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('posted','reversed')),
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS dinex_cashbook_entries_date_idx ON dinex_cashbook_entries(occurred_on DESC,entry_number DESC);
CREATE INDEX IF NOT EXISTS dinex_cashbook_entries_direction_method_idx ON dinex_cashbook_entries(direction,method,status);
CREATE INDEX IF NOT EXISTS dinex_cashbook_entry_events_entry_idx ON dinex_cashbook_entry_events(entry_id,created_at);

-- Cash/bank accounts and transfers. Existing source records remain authoritative;
-- nullable account IDs preserve historical postings whose account is unknown.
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
