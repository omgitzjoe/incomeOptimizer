-- Optional, enabled for the owner preview only after this file is applied.
BEGIN;
CREATE TABLE income_optimizer.preview_acknowledgments (
    user_id uuid NOT NULL,
    version text NOT NULL,
    accepted_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, version)
);
ALTER TABLE income_optimizer.preview_acknowledgments ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_optimizer.preview_acknowledgments FORCE ROW LEVEL SECURITY;
CREATE POLICY preview_own_ack ON income_optimizer.preview_acknowledgments
    FOR ALL TO income_cloud
    USING (user_id = nullif(current_setting('income.user_id', true), '')::uuid)
    WITH CHECK (user_id = nullif(current_setting('income.user_id', true), '')::uuid);
REVOKE ALL ON income_optimizer.preview_acknowledgments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON income_optimizer.preview_acknowledgments TO income_cloud;
GRANT INSERT (user_id, version) ON income_optimizer.preview_acknowledgments TO income_cloud;
CREATE TABLE income_optimizer.benefits_household_setup (
    user_id uuid PRIMARY KEY,
    household_size int NOT NULL CHECK (household_size BETWEEN 1 AND 999)
);
ALTER TABLE income_optimizer.benefits_household_setup ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_optimizer.benefits_household_setup FORCE ROW LEVEL SECURITY;
CREATE POLICY benefits_own_setup ON income_optimizer.benefits_household_setup
    FOR ALL TO income_cloud
    USING (user_id = nullif(current_setting('income.user_id', true), '')::uuid)
    WITH CHECK (user_id = nullif(current_setting('income.user_id', true), '')::uuid);
REVOKE ALL ON income_optimizer.benefits_household_setup FROM PUBLIC, anon, authenticated;
GRANT SELECT ON income_optimizer.benefits_household_setup TO income_cloud;
GRANT INSERT (user_id, household_size), UPDATE (household_size)
    ON income_optimizer.benefits_household_setup TO income_cloud;
COMMIT;
