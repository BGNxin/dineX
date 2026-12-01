BEGIN;

-- Business-specific values are deliberately nullable. DINEX does not guess GST
-- registration, quote validity or payment terms for the business.
ALTER TABLE dinex_business_profile ADD COLUMN IF NOT EXISTS gst_registration_status text NOT NULL DEFAULT 'unconfigured';
ALTER TABLE dinex_business_profile ADD COLUMN IF NOT EXISTS gstin text NOT NULL DEFAULT '';
ALTER TABLE dinex_business_profile ADD COLUMN IF NOT EXISTS supplier_state_code char(2);
ALTER TABLE dinex_business_profile ADD COLUMN IF NOT EXISTS default_sac_code text NOT NULL DEFAULT '';
ALTER TABLE dinex_business_profile ADD COLUMN IF NOT EXISTS default_quote_validity_days smallint;
ALTER TABLE dinex_business_profile ADD COLUMN IF NOT EXISTS default_payment_due_days smallint;
ALTER TABLE dinex_business_profile ADD COLUMN IF NOT EXISTS msme_classification text NOT NULL DEFAULT 'unconfigured';
ALTER TABLE dinex_business_profile ADD COLUMN IF NOT EXISTS udyam_registration_number text NOT NULL DEFAULT '';
ALTER TABLE dinex_business_profile DROP CONSTRAINT IF EXISTS dinex_business_profile_gst_registration_status_check;
ALTER TABLE dinex_business_profile ADD CONSTRAINT dinex_business_profile_gst_registration_status_check CHECK (gst_registration_status IN ('unconfigured','unregistered','regular','composition'));
ALTER TABLE dinex_business_profile DROP CONSTRAINT IF EXISTS dinex_business_profile_due_days_check;
ALTER TABLE dinex_business_profile ADD CONSTRAINT dinex_business_profile_due_days_check CHECK ((default_quote_validity_days IS NULL OR default_quote_validity_days BETWEEN 1 AND 365) AND (default_payment_due_days IS NULL OR default_payment_due_days BETWEEN 0 AND 365) AND (msme_classification NOT IN ('micro','small') OR default_payment_due_days IS NULL OR default_payment_due_days<=45));
ALTER TABLE dinex_business_profile DROP CONSTRAINT IF EXISTS dinex_business_profile_msme_check;
ALTER TABLE dinex_business_profile ADD CONSTRAINT dinex_business_profile_msme_check CHECK (msme_classification IN ('unconfigured','not_applicable','micro','small','medium') AND (msme_classification NOT IN ('micro','small') OR length(btrim(udyam_registration_number)) BETWEEN 5 AND 30));
ALTER TABLE dinex_business_profile DROP CONSTRAINT IF EXISTS dinex_business_profile_gstin_check;
ALTER TABLE dinex_business_profile ADD CONSTRAINT dinex_business_profile_gstin_check CHECK (gstin='' OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$');
ALTER TABLE dinex_business_profile DROP CONSTRAINT IF EXISTS dinex_business_profile_supplier_state_check;
ALTER TABLE dinex_business_profile ADD CONSTRAINT dinex_business_profile_supplier_state_check CHECK (supplier_state_code IS NULL OR supplier_state_code ~ '^[0-9]{2}$');

ALTER TABLE dinex_catering_bookings ADD COLUMN IF NOT EXISTS venue_address text NOT NULL DEFAULT '';
ALTER TABLE dinex_catering_bookings ADD COLUMN IF NOT EXISTS venue_state_code char(2);
ALTER TABLE dinex_catering_bookings ADD COLUMN IF NOT EXISTS recipient_gstin text NOT NULL DEFAULT '';
ALTER TABLE dinex_catering_bookings ADD COLUMN IF NOT EXISTS recipient_state_code char(2);
ALTER TABLE dinex_catering_bookings DROP CONSTRAINT IF EXISTS dinex_catering_bookings_tax_location_check;
ALTER TABLE dinex_catering_bookings ADD CONSTRAINT dinex_catering_bookings_tax_location_check CHECK ((venue_state_code IS NULL OR venue_state_code ~ '^[0-9]{2}$') AND (recipient_state_code IS NULL OR recipient_state_code ~ '^[0-9]{2}$') AND (recipient_gstin='' OR recipient_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'));

ALTER TABLE dinex_catering_quotes ADD COLUMN IF NOT EXISTS valid_until date;
ALTER TABLE dinex_catering_quotes ADD COLUMN IF NOT EXISTS cancellation_terms text NOT NULL DEFAULT '';
ALTER TABLE dinex_catering_quotes ADD COLUMN IF NOT EXISTS cancellation_fee_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (cancellation_fee_amount >= 0);
ALTER TABLE dinex_catering_quotes ADD COLUMN IF NOT EXISTS cancellation_fee_tax_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (cancellation_fee_tax_amount >= 0);
ALTER TABLE dinex_catering_quotes DROP CONSTRAINT IF EXISTS dinex_catering_quotes_status_check;
ALTER TABLE dinex_catering_quotes ADD CONSTRAINT dinex_catering_quotes_status_check CHECK (status IN ('offered','accepted','rejected','withdrawn','superseded','expired'));
ALTER TABLE dinex_catering_quote_lines ADD COLUMN IF NOT EXISTS tax_treatment text NOT NULL DEFAULT 'review_required';
ALTER TABLE dinex_catering_quote_lines ADD COLUMN IF NOT EXISTS sac_code text NOT NULL DEFAULT '';
ALTER TABLE dinex_catering_quote_lines ADD COLUMN IF NOT EXISTS tax_rate_percent numeric(5,2);
ALTER TABLE dinex_catering_quote_lines ADD COLUMN IF NOT EXISTS cgst_amount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE dinex_catering_quote_lines ADD COLUMN IF NOT EXISTS sgst_amount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE dinex_catering_quote_lines ADD COLUMN IF NOT EXISTS igst_amount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE dinex_catering_quote_lines DROP CONSTRAINT IF EXISTS dinex_catering_quote_lines_tax_check;
ALTER TABLE dinex_catering_quote_lines ADD CONSTRAINT dinex_catering_quote_lines_tax_check CHECK (
  tax_treatment IN ('review_required','not_applicable','taxable','exempt','nil_rated','zero_rated','non_gst') AND
  (tax_rate_percent IS NULL OR tax_rate_percent BETWEEN 0 AND 100) AND
  cgst_amount >= 0 AND sgst_amount >= 0 AND igst_amount >= 0 AND
  (tax_treatment='review_required' OR (tax_amount = cgst_amount + sgst_amount + igst_amount AND
    ((tax_treatment='taxable' AND tax_rate_percent IS NOT NULL AND length(sac_code) BETWEEN 6 AND 8) OR
     (tax_treatment<>'taxable' AND tax_rate_percent IS NULL AND cgst_amount=0 AND sgst_amount=0 AND igst_amount=0 AND tax_amount=0)) AND
    (NOT (cgst_amount>0 OR sgst_amount>0) OR (abs(cgst_amount-sgst_amount)<=0.01 AND igst_amount=0)) AND
    (igst_amount=0 OR (cgst_amount=0 AND sgst_amount=0))))
);

CREATE TABLE IF NOT EXISTS dinex_catering_cancellations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid NOT NULL UNIQUE REFERENCES dinex_catering_bookings(id) ON DELETE RESTRICT,
  quote_id uuid REFERENCES dinex_catering_quotes(id) ON DELETE RESTRICT,
  charge_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (charge_amount >= 0),
  tax_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  cancellation_terms text NOT NULL DEFAULT '',
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  actor_user_id uuid NOT NULL REFERENCES dinex_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  idempotency_key text NOT NULL UNIQUE,
  request_hash text NOT NULL
);
CREATE INDEX IF NOT EXISTS dinex_catering_cancellations_date_idx ON dinex_catering_cancellations(created_at DESC);

ALTER TABLE dinex_catering_invoices ADD COLUMN IF NOT EXISTS invoice_type text NOT NULL DEFAULT 'service';
ALTER TABLE dinex_catering_invoices ADD COLUMN IF NOT EXISTS cancellation_id uuid REFERENCES dinex_catering_cancellations(id) ON DELETE RESTRICT;
ALTER TABLE dinex_catering_invoices ADD COLUMN IF NOT EXISTS due_date date;
ALTER TABLE dinex_catering_invoices ADD COLUMN IF NOT EXISTS supply_date date;
ALTER TABLE dinex_catering_invoices DROP CONSTRAINT IF EXISTS dinex_catering_invoices_quote_id_key;
ALTER TABLE dinex_catering_invoices DROP CONSTRAINT IF EXISTS dinex_catering_invoices_type_check;
ALTER TABLE dinex_catering_invoices ADD CONSTRAINT dinex_catering_invoices_type_check CHECK ((invoice_type='service' AND cancellation_id IS NULL) OR (invoice_type='cancellation' AND cancellation_id IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS dinex_catering_invoices_quote_type_idx ON dinex_catering_invoices(quote_id,invoice_type) WHERE invoice_type='service';
CREATE UNIQUE INDEX IF NOT EXISTS dinex_catering_invoices_cancellation_idx ON dinex_catering_invoices(cancellation_id) WHERE cancellation_id IS NOT NULL;
ALTER TABLE dinex_catering_invoice_lines ALTER COLUMN quote_line_id DROP NOT NULL;
ALTER TABLE dinex_catering_invoice_lines ADD COLUMN IF NOT EXISTS sac_code text NOT NULL DEFAULT '';
ALTER TABLE dinex_catering_invoice_lines ADD COLUMN IF NOT EXISTS tax_treatment text NOT NULL DEFAULT 'review_required';
ALTER TABLE dinex_catering_invoice_lines ADD COLUMN IF NOT EXISTS tax_rate_percent numeric(5,2);
ALTER TABLE dinex_catering_invoice_lines ADD COLUMN IF NOT EXISTS cgst_amount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE dinex_catering_invoice_lines ADD COLUMN IF NOT EXISTS sgst_amount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE dinex_catering_invoice_lines ADD COLUMN IF NOT EXISTS igst_amount numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE dinex_catering_invoice_lines DROP CONSTRAINT IF EXISTS dinex_catering_invoice_lines_tax_check;
ALTER TABLE dinex_catering_invoice_lines ADD CONSTRAINT dinex_catering_invoice_lines_tax_check CHECK (
  tax_treatment IN ('review_required','not_applicable','taxable','exempt','nil_rated','zero_rated','non_gst') AND
  (tax_rate_percent IS NULL OR tax_rate_percent BETWEEN 0 AND 100) AND
  cgst_amount >= 0 AND sgst_amount >= 0 AND igst_amount >= 0 AND
  (tax_treatment='review_required' OR (tax_amount = cgst_amount + sgst_amount + igst_amount AND
    ((tax_treatment='taxable' AND tax_rate_percent IS NOT NULL AND length(sac_code) BETWEEN 6 AND 8) OR
     (tax_treatment<>'taxable' AND tax_rate_percent IS NULL AND cgst_amount=0 AND sgst_amount=0 AND igst_amount=0 AND tax_amount=0)) AND
    (NOT (cgst_amount>0 OR sgst_amount>0) OR (abs(cgst_amount-sgst_amount)<=0.01 AND igst_amount=0)) AND
    (igst_amount=0 OR (cgst_amount=0 AND sgst_amount=0))))
);

CREATE TABLE IF NOT EXISTS dinex_catering_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  refund_number bigint GENERATED BY DEFAULT AS IDENTITY UNIQUE,
  payment_id uuid NOT NULL REFERENCES dinex_catering_payments(id) ON DELETE RESTRICT,
  booking_id uuid NOT NULL REFERENCES dinex_catering_bookings(id) ON DELETE RESTRICT,
  invoice_id uuid REFERENCES dinex_catering_invoices(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash','upi','bank','other')),
  account_id uuid NOT NULL REFERENCES dinex_cashbook_accounts(id) ON DELETE RESTRICT,
  occurred_on date NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 5 AND 500),
  idempotency_key text NOT NULL UNIQUE,
  request_hash text NOT NULL,
  actor_user_id uuid NOT NULL REFERENCES dinex_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dinex_catering_refunds_payment_idx ON dinex_catering_refunds(payment_id,created_at DESC);
CREATE INDEX IF NOT EXISTS dinex_catering_refunds_invoice_idx ON dinex_catering_refunds(invoice_id,created_at DESC);

CREATE TABLE IF NOT EXISTS dinex_catering_fulfillment_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fulfillment_id uuid NOT NULL REFERENCES dinex_catering_fulfillments(id) ON DELETE RESTRICT,
  centre_id uuid NOT NULL REFERENCES dinex_kitchen_centres(id) ON DELETE RESTRICT,
  planned_quantity integer NOT NULL CHECK (planned_quantity > 0),
  prepared_quantity integer CHECK (prepared_quantity IS NULL OR prepared_quantity BETWEEN 0 AND planned_quantity),
  dispatched_quantity integer CHECK (dispatched_quantity IS NULL OR (prepared_quantity IS NOT NULL AND dispatched_quantity BETWEEN 0 AND prepared_quantity)),
  accepted_quantity integer CHECK (accepted_quantity IS NULL OR (dispatched_quantity IS NOT NULL AND accepted_quantity BETWEEN 0 AND dispatched_quantity)),
  active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL REFERENCES dinex_users(id) ON DELETE RESTRICT,
  updated_by uuid NOT NULL REFERENCES dinex_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS dinex_catering_fulfillment_assignments_active_idx ON dinex_catering_fulfillment_assignments(fulfillment_id,centre_id) WHERE active;
CREATE INDEX IF NOT EXISTS dinex_catering_fulfillment_assignments_centre_idx ON dinex_catering_fulfillment_assignments(centre_id,active,updated_at DESC);
ALTER TABLE dinex_catering_fulfillment_events ADD COLUMN IF NOT EXISTS assignment_id uuid REFERENCES dinex_catering_fulfillment_assignments(id) ON DELETE RESTRICT;
ALTER TABLE dinex_catering_fulfillment_events ADD COLUMN IF NOT EXISTS centre_id uuid REFERENCES dinex_kitchen_centres(id) ON DELETE RESTRICT;
ALTER TABLE dinex_catering_fulfillment_events DROP CONSTRAINT IF EXISTS dinex_catering_fulfillment_events_action_check;
ALTER TABLE dinex_catering_fulfillment_events ADD CONSTRAINT dinex_catering_fulfillment_events_action_check CHECK (action IN ('prepared','dispatched','accepted','routed','routing_revised'));

ALTER TABLE dinex_catering_financial_events DROP CONSTRAINT IF EXISTS dinex_catering_financial_events_entity_type_check;
ALTER TABLE dinex_catering_financial_events ADD CONSTRAINT dinex_catering_financial_events_entity_type_check CHECK (entity_type IN ('quote','invoice','credit_note','payment','allocation','refund','cancellation'));

CREATE OR REPLACE FUNCTION dinex_catering_guard_refund() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p_booking uuid; p_amount numeric(12,2); p_status text; available numeric(12,2); i_booking uuid;
BEGIN
  SELECT booking_id,amount,status INTO p_booking,p_amount,p_status FROM dinex_catering_payments WHERE id=NEW.payment_id FOR UPDATE;
  IF p_booking IS NULL OR p_booking IS DISTINCT FROM NEW.booking_id OR p_status IS DISTINCT FROM 'posted' THEN RAISE EXCEPTION 'Refund must reference a posted payment for this booking'; END IF;
  IF NEW.invoice_id IS NULL THEN
    SELECT p_amount-COALESCE((SELECT sum(amount) FROM dinex_catering_payment_allocations WHERE payment_id=NEW.payment_id),0)-COALESCE((SELECT sum(amount) FROM dinex_catering_refunds WHERE payment_id=NEW.payment_id AND invoice_id IS NULL),0)
      INTO available;
  ELSE
    SELECT booking_id INTO i_booking FROM dinex_catering_invoices WHERE id=NEW.invoice_id FOR UPDATE;
    IF i_booking IS DISTINCT FROM NEW.booking_id THEN RAISE EXCEPTION 'Refund invoice must belong to the same booking'; END IF;
    SELECT COALESCE((SELECT sum(amount) FROM dinex_catering_payment_allocations WHERE payment_id=NEW.payment_id AND invoice_id=NEW.invoice_id),0)-COALESCE((SELECT sum(amount) FROM dinex_catering_refunds WHERE payment_id=NEW.payment_id AND invoice_id=NEW.invoice_id),0)
      INTO available;
  END IF;
  IF NEW.amount>available THEN RAISE EXCEPTION 'Refund exceeds the payment amount available for this advance or invoice'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dinex_catering_refund_guard ON dinex_catering_refunds;
CREATE TRIGGER dinex_catering_refund_guard BEFORE INSERT ON dinex_catering_refunds FOR EACH ROW EXECUTE FUNCTION dinex_catering_guard_refund();

CREATE OR REPLACE FUNCTION dinex_catering_guard_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE payment_booking uuid; payment_amount numeric(12,2); payment_status text; invoice_booking uuid; invoice_total numeric(12,2); available numeric(12,2);
BEGIN
  SELECT booking_id,amount,status INTO payment_booking,payment_amount,payment_status FROM dinex_catering_payments WHERE id=NEW.payment_id FOR UPDATE;
  SELECT booking_id,total INTO invoice_booking,invoice_total FROM dinex_catering_invoices WHERE id=NEW.invoice_id FOR UPDATE;
  IF payment_status IS DISTINCT FROM 'posted' OR payment_booking IS DISTINCT FROM invoice_booking THEN RAISE EXCEPTION 'Allocation must link a posted payment and invoice for the same booking'; END IF;
  IF (SELECT COALESCE(sum(amount),0) FROM dinex_catering_payment_allocations WHERE payment_id=NEW.payment_id) + NEW.amount > payment_amount THEN RAISE EXCEPTION 'Payment allocations exceed the posted receipt'; END IF;
  SELECT invoice_total-COALESCE((SELECT sum(amount) FROM dinex_catering_credit_notes WHERE invoice_id=NEW.invoice_id),0)-COALESCE((SELECT sum(a.amount) FROM dinex_catering_payment_allocations a JOIN dinex_catering_payments p ON p.id=a.payment_id WHERE a.invoice_id=NEW.invoice_id AND p.status='posted'),0)+COALESCE((SELECT sum(amount) FROM dinex_catering_refunds WHERE invoice_id=NEW.invoice_id),0) INTO available;
  IF NEW.amount > available THEN RAISE EXCEPTION 'Invoice allocation exceeds outstanding balance'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dinex_catering_allocation_guard ON dinex_catering_payment_allocations;
CREATE TRIGGER dinex_catering_allocation_guard BEFORE INSERT ON dinex_catering_payment_allocations FOR EACH ROW EXECUTE FUNCTION dinex_catering_guard_allocation();

CREATE OR REPLACE FUNCTION dinex_catering_guard_credit_note() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE available numeric(12,2);
BEGIN
  SELECT i.total-COALESCE((SELECT sum(amount) FROM dinex_catering_credit_notes WHERE invoice_id=i.id),0)-COALESCE((SELECT sum(a.amount) FROM dinex_catering_payment_allocations a JOIN dinex_catering_payments p ON p.id=a.payment_id WHERE a.invoice_id=i.id AND p.status='posted'),0)+COALESCE((SELECT sum(amount) FROM dinex_catering_refunds WHERE invoice_id=i.id),0)
    INTO available FROM dinex_catering_invoices i WHERE i.id=NEW.invoice_id FOR UPDATE;
  IF available IS NULL OR NEW.amount > available THEN RAISE EXCEPTION 'Credit note exceeds invoice outstanding balance'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dinex_catering_credit_note_guard ON dinex_catering_credit_notes;
CREATE TRIGGER dinex_catering_credit_note_guard BEFORE INSERT ON dinex_catering_credit_notes FOR EACH ROW EXECUTE FUNCTION dinex_catering_guard_credit_note();

CREATE OR REPLACE FUNCTION dinex_catering_guard_refund_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Catering refunds are append-only'; END $$;
DROP TRIGGER IF EXISTS dinex_catering_refunds_immutable ON dinex_catering_refunds;
CREATE TRIGGER dinex_catering_refunds_immutable BEFORE UPDATE OR DELETE ON dinex_catering_refunds FOR EACH ROW EXECUTE FUNCTION dinex_catering_guard_refund_immutable();

CREATE OR REPLACE FUNCTION dinex_catering_guard_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE planned integer; already_assigned integer;
BEGIN
  SELECT planned_quantity INTO planned FROM dinex_catering_fulfillments WHERE id=NEW.fulfillment_id FOR UPDATE;
  IF planned IS NULL THEN RAISE EXCEPTION 'Catering fulfillment does not exist'; END IF;
  IF TG_OP='INSERT' AND NEW.active THEN
    SELECT COALESCE(sum(planned_quantity),0) INTO already_assigned FROM dinex_catering_fulfillment_assignments WHERE fulfillment_id=NEW.fulfillment_id AND active;
    IF already_assigned+NEW.planned_quantity>planned THEN RAISE EXCEPTION 'Centre assignment quantities exceed the accepted quote plan'; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dinex_catering_assignment_guard ON dinex_catering_fulfillment_assignments;
CREATE TRIGGER dinex_catering_assignment_guard BEFORE INSERT ON dinex_catering_fulfillment_assignments FOR EACH ROW EXECUTE FUNCTION dinex_catering_guard_assignment();

CREATE OR REPLACE FUNCTION dinex_catering_guard_quote_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Quotes cannot be deleted'; END IF;
  IF NEW.booking_id IS DISTINCT FROM OLD.booking_id OR NEW.revision IS DISTINCT FROM OLD.revision OR NEW.subtotal IS DISTINCT FROM OLD.subtotal OR NEW.tax_amount IS DISTINCT FROM OLD.tax_amount OR NEW.total IS DISTINCT FROM OLD.total OR NEW.tax_note IS DISTINCT FROM OLD.tax_note OR NEW.terms IS DISTINCT FROM OLD.terms OR NEW.valid_until IS DISTINCT FROM OLD.valid_until OR NEW.cancellation_terms IS DISTINCT FROM OLD.cancellation_terms OR NEW.cancellation_fee_amount IS DISTINCT FROM OLD.cancellation_fee_amount OR NEW.cancellation_fee_tax_amount IS DISTINCT FROM OLD.cancellation_fee_tax_amount OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.request_hash IS DISTINCT FROM OLD.request_hash OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN RAISE EXCEPTION 'Quote terms and amounts are immutable'; END IF;
  IF OLD.status NOT IN ('offered','rejected','withdrawn') OR NEW.status NOT IN ('accepted','rejected','withdrawn','superseded','expired') THEN RAISE EXCEPTION 'Invalid quote state transition'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dinex_catering_quotes_immutable ON dinex_catering_quotes;
CREATE TRIGGER dinex_catering_quotes_immutable BEFORE UPDATE OR DELETE ON dinex_catering_quotes FOR EACH ROW EXECUTE FUNCTION dinex_catering_guard_quote_update();

ALTER TABLE dinex_catering_payment_reversals ADD COLUMN IF NOT EXISTS actor_user_id uuid REFERENCES dinex_users(id) ON DELETE RESTRICT;
CREATE OR REPLACE FUNCTION dinex_catering_guard_payment_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Catering payments cannot be deleted'; END IF;
  IF NEW.booking_id IS DISTINCT FROM OLD.booking_id OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.method IS DISTINCT FROM OLD.method OR NEW.account_id IS DISTINCT FROM OLD.account_id OR NEW.reference IS DISTINCT FROM OLD.reference OR NEW.note IS DISTINCT FROM OLD.note OR NEW.occurred_on IS DISTINCT FROM OLD.occurred_on OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.request_hash IS DISTINCT FROM OLD.request_hash OR NEW.posted_by IS DISTINCT FROM OLD.posted_by OR NEW.posted_at IS DISTINCT FROM OLD.posted_at THEN RAISE EXCEPTION 'Posted payment values are immutable'; END IF;
  IF OLD.status<>'posted' OR NEW.status<>'reversed' OR EXISTS(SELECT 1 FROM dinex_catering_refunds WHERE payment_id=OLD.id) OR NOT EXISTS(SELECT 1 FROM dinex_catering_payment_reversals WHERE payment_id=OLD.id) THEN RAISE EXCEPTION 'Payments with refunds can only be corrected through their refund history; other payments require an audited reversal'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS dinex_catering_payments_immutable ON dinex_catering_payments;
CREATE TRIGGER dinex_catering_payments_immutable BEFORE UPDATE OR DELETE ON dinex_catering_payments FOR EACH ROW EXECUTE FUNCTION dinex_catering_guard_payment_update();

COMMIT;
