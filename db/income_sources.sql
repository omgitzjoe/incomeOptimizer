-- Reusable source names for each income category. Apply after cloud_auth.sql in cloud.
BEGIN;
CREATE TABLE IF NOT EXISTS income_optimizer.income_sources (
    household_id bigint NOT NULL REFERENCES income_optimizer.households(id) ON DELETE CASCADE,
    category text NOT NULL CHECK (category IN ('paycheck', 'gig', 'other')),
    name text NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 120)
);
CREATE UNIQUE INDEX IF NOT EXISTS income_sources_name_idx
    ON income_optimizer.income_sources (household_id, category, lower(name));
ALTER TABLE income_optimizer.income_sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON income_optimizer.income_sources FROM PUBLIC;
DO $$ BEGIN
    IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='income_optimizer'
        AND table_name='households' AND column_name='owner_id') THEN
        DROP POLICY IF EXISTS income_source_owner ON income_optimizer.income_sources;
        CREATE POLICY income_source_owner ON income_optimizer.income_sources
            FOR ALL TO income_cloud
            USING (household_id IN (SELECT h.id FROM income_optimizer.households h
                WHERE h.owner_id = (SELECT nullif(current_setting('income.user_id',true),'')::uuid)))
            WITH CHECK (household_id IN (SELECT h.id FROM income_optimizer.households h
                WHERE h.owner_id = (SELECT nullif(current_setting('income.user_id',true),'')::uuid)));
        GRANT SELECT, INSERT ON income_optimizer.income_sources TO income_cloud;
    END IF;
END $$;
COMMIT;
