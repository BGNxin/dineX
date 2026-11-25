BEGIN;

ALTER TABLE dinex_hospital_kitchen_events
  DROP CONSTRAINT IF EXISTS dinex_hospital_kitchen_events_action_check;
ALTER TABLE dinex_hospital_kitchen_events
  ADD CONSTRAINT dinex_hospital_kitchen_events_action_check
  CHECK (action IN ('assigned','prepared','dispatched','accepted','cancelled'));

COMMIT;
