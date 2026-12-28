-- Cloud-only: legacy membership never authorizes a private ledger. Sharing is
-- reserved for a future, separate monthly-summary interface, not raw tables.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER POLICY household_read ON income_optimizer.households
    USING (owner_id = (SELECT nullif(current_setting('income.user_id', true), '')::uuid));

-- Restrictive policies remain in force even if future migrations add permissive
-- policies. They cover reads, inserts, edits and deletes (including direct SQL).
DROP POLICY IF EXISTS private_household_owner ON income_optimizer.households;
CREATE POLICY private_household_owner ON income_optimizer.households
    AS RESTRICTIVE FOR ALL TO income_cloud
    USING (owner_id = (SELECT nullif(current_setting('income.user_id', true), '')::uuid))
    WITH CHECK (owner_id = (SELECT nullif(current_setting('income.user_id', true), '')::uuid));

DROP POLICY IF EXISTS private_person_owner ON income_optimizer.people;
CREATE POLICY private_person_owner ON income_optimizer.people
    AS RESTRICTIVE FOR ALL TO income_cloud
    USING (household_id IN (SELECT id FROM income_optimizer.households
        WHERE owner_id = (SELECT nullif(current_setting('income.user_id', true), '')::uuid)))
    WITH CHECK (household_id IN (SELECT id FROM income_optimizer.households
        WHERE owner_id = (SELECT nullif(current_setting('income.user_id', true), '')::uuid)));

DO $$
DECLARE
    target text;
    owned_person text := $rule$
        person_id IN (
            SELECT p.id FROM income_optimizer.people p
            JOIN income_optimizer.households h ON h.id=p.household_id
            WHERE h.owner_id=(SELECT nullif(current_setting('income.user_id', true), '')::uuid)
        )
    $rule$;
BEGIN
    FOREACH target IN ARRAY ARRAY['income_entries', 'expense_entries', 'mileage_weeks'] LOOP
        EXECUTE format('DROP POLICY IF EXISTS private_ledger_owner ON income_optimizer.%I', target);
        EXECUTE format(
            'CREATE POLICY private_ledger_owner ON income_optimizer.%I AS RESTRICTIVE FOR ALL TO income_cloud USING (%s) WITH CHECK (%s)',
            target, owned_person, owned_person);
    END LOOP;
END $$;

COMMIT;
