-- Add only account-owned review acknowledgment preferences. No ledger changes.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE income_optimizer.benefits_household_setup
    ADD COLUMN IF NOT EXISTS review_dismissals jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(review_dismissals) = 'object');
GRANT UPDATE (review_dismissals) ON income_optimizer.benefits_household_setup TO income_cloud;
COMMIT;
