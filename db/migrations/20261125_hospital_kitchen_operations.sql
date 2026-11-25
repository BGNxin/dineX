BEGIN;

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

COMMIT;
