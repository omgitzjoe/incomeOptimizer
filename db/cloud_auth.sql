-- Apply as database owner after schema.sql. Provision income_cloud separately.
BEGIN;
ALTER ROLE income_cloud NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER TABLE income_optimizer.households
    ADD COLUMN owner_id uuid DEFAULT nullif(current_setting('income.user_id', true), '')::uuid UNIQUE;
CREATE TABLE income_optimizer.household_members (
    household_id bigint NOT NULL REFERENCES income_optimizer.households(id) ON DELETE CASCADE,
    user_id uuid NOT NULL,
    PRIMARY KEY (household_id, user_id)
);
CREATE INDEX household_members_user_idx ON income_optimizer.household_members(user_id);

ALTER TABLE income_optimizer.households ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_optimizer.household_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_optimizer.people ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_optimizer.income_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_optimizer.expense_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE income_optimizer.mileage_weeks ENABLE ROW LEVEL SECURITY;

CREATE POLICY own_membership ON income_optimizer.household_members FOR SELECT TO income_cloud
USING (user_id = nullif(current_setting('income.user_id', true), '')::uuid);
CREATE POLICY household_read ON income_optimizer.households FOR SELECT TO income_cloud
USING (owner_id = nullif(current_setting('income.user_id', true), '')::uuid OR
    EXISTS (SELECT FROM income_optimizer.household_members m WHERE m.household_id = households.id));
CREATE POLICY household_create ON income_optimizer.households FOR INSERT TO income_cloud
WITH CHECK (owner_id = nullif(current_setting('income.user_id', true), '')::uuid);

CREATE POLICY household_people ON income_optimizer.people TO income_cloud
USING (household_id IN (SELECT id FROM income_optimizer.households));
CREATE POLICY household_income ON income_optimizer.income_entries TO income_cloud
USING (person_id IN (SELECT id FROM income_optimizer.people));
CREATE POLICY household_expenses ON income_optimizer.expense_entries TO income_cloud
USING (person_id IN (SELECT id FROM income_optimizer.people));
CREATE POLICY household_miles ON income_optimizer.mileage_weeks TO income_cloud
USING (person_id IN (SELECT id FROM income_optimizer.people));

GRANT USAGE ON SCHEMA income_optimizer TO income_cloud;
GRANT SELECT ON ALL TABLES IN SCHEMA income_optimizer TO income_cloud;
GRANT INSERT (name) ON income_optimizer.households TO income_cloud;
GRANT INSERT ON income_optimizer.people, income_optimizer.income_entries,
    income_optimizer.expense_entries, income_optimizer.mileage_weeks TO income_cloud;
GRANT DELETE ON income_optimizer.income_entries, income_optimizer.expense_entries,
    income_optimizer.mileage_weeks TO income_cloud;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA income_optimizer TO income_cloud;
GRANT EXECUTE ON FUNCTION income_optimizer.household_report(bigint, daterange) TO income_cloud;
COMMIT;
