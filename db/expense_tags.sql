-- Reusable optional tags for vehicle and other business expenses. Apply after cloud_auth.sql in cloud.
BEGIN;
ALTER TABLE income_optimizer.expense_entries ADD COLUMN IF NOT EXISTS tag text;
ALTER TABLE income_optimizer.expense_entries
    DROP CONSTRAINT IF EXISTS expense_entries_description_check,
    DROP CONSTRAINT IF EXISTS expense_entries_tag_check,
    DROP CONSTRAINT IF EXISTS expense_entries_description_or_tag_check;
ALTER TABLE income_optimizer.expense_entries
    ADD CONSTRAINT expense_entries_tag_check CHECK (tag IS NULL OR (tag = btrim(tag) AND char_length(tag) BETWEEN 1 AND 120)),
    ADD CONSTRAINT expense_entries_description_or_tag_check CHECK (btrim(description) <> '' OR tag IS NOT NULL);
CREATE TABLE IF NOT EXISTS income_optimizer.expense_tags (
    household_id bigint NOT NULL REFERENCES income_optimizer.households(id) ON DELETE CASCADE,
    category text NOT NULL CHECK (category IN ('vehicle', 'work')),
    name text NOT NULL CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 120)
);
CREATE UNIQUE INDEX IF NOT EXISTS expense_tags_name_idx
    ON income_optimizer.expense_tags (household_id, category, lower(name));
ALTER TABLE income_optimizer.expense_tags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON income_optimizer.expense_tags FROM PUBLIC;
DO $$ BEGIN
    IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='income_optimizer'
        AND table_name='households' AND column_name='owner_id') THEN
        DROP POLICY IF EXISTS expense_tag_owner ON income_optimizer.expense_tags;
        CREATE POLICY expense_tag_owner ON income_optimizer.expense_tags
            FOR ALL TO income_cloud
            USING (household_id IN (SELECT h.id FROM income_optimizer.households h
                WHERE h.owner_id = (SELECT nullif(current_setting('income.user_id',true),'')::uuid)))
            WITH CHECK (household_id IN (SELECT h.id FROM income_optimizer.households h
                WHERE h.owner_id = (SELECT nullif(current_setting('income.user_id',true),'')::uuid)));
        GRANT UPDATE (tag) ON income_optimizer.expense_entries TO income_cloud;
        GRANT SELECT, INSERT ON income_optimizer.expense_tags TO income_cloud;
    END IF;
END $$;
COMMIT;
