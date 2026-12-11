-- Apply after cloud_auth.sql to let private ledger owners correct their records.
-- Update values only; identifiers and people cannot be reassigned.
BEGIN;
GRANT UPDATE (received_on, kind, amount, source) ON income_optimizer.income_entries TO income_cloud;
GRANT UPDATE (paid_on, kind, amount, description) ON income_optimizer.expense_entries TO income_cloud;
GRANT UPDATE (week_ending, work_miles, total_miles) ON income_optimizer.mileage_weeks TO income_cloud;

DO $$
DECLARE
    target text;
    owned_person text := $rule$
        person_id IN (
            SELECT p.id FROM income_optimizer.people p
            JOIN income_optimizer.households h ON h.id = p.household_id
            WHERE h.owner_id = (SELECT nullif(current_setting('income.user_id', true), '')::uuid)
        )
    $rule$;
BEGIN
    FOREACH target IN ARRAY ARRAY['income_entries','expense_entries','mileage_weeks'] LOOP
        EXECUTE format('DROP POLICY IF EXISTS owner_edits ON income_optimizer.%I', target);
        EXECUTE format(
            'CREATE POLICY owner_edits ON income_optimizer.%I AS RESTRICTIVE FOR UPDATE TO income_cloud USING (%s) WITH CHECK (%s)',
            target, owned_person, owned_person
        );
    END LOOP;
END $$;
COMMIT;
