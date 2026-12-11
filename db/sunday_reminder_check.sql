-- Run after entry_reminders.sql. Stores one aggregate per household, not ledger details.
BEGIN;
CREATE TABLE IF NOT EXISTS income_optimizer.reminder_sunday_checks (
    household_id bigint PRIMARY KEY REFERENCES income_optimizer.households(id) ON DELETE CASCADE,
    checked_for date NOT NULL CHECK (EXTRACT(ISODOW FROM checked_for)=7),
    missing_count integer NOT NULL CHECK (missing_count >= 0)
);
ALTER TABLE income_optimizer.reminder_sunday_checks ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
    IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='income_optimizer'
                AND table_name='households' AND column_name='owner_id') THEN
        DROP POLICY IF EXISTS sunday_check_owner ON income_optimizer.reminder_sunday_checks;
        CREATE POLICY sunday_check_owner ON income_optimizer.reminder_sunday_checks FOR SELECT TO income_cloud
            USING (household_id IN (SELECT id FROM income_optimizer.households
                    WHERE owner_id=(SELECT nullif(current_setting('income.user_id',true),'')::uuid)));
        GRANT SELECT ON income_optimizer.reminder_sunday_checks TO income_cloud;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION income_optimizer.run_sunday_reminder_check(local_sunday date)
RETURNS void LANGUAGE sql SET search_path = pg_catalog AS $$
    WITH reminders AS (
        SELECT r.*, p.household_id, local_sunday - 1 AS cutoff,
            CASE r.cadence WHEN 'weekly' THEN 7 WHEN 'biweekly' THEN 14 END AS days,
            EXTRACT(DAY FROM r.first_due)::int AS day_of_month
        FROM income_optimizer.entry_reminders r
        JOIN income_optimizer.people p ON p.id=r.person_id
        WHERE EXTRACT(ISODOW FROM local_sunday)=7
    ), candidate AS (
        SELECT r.*, CASE
            WHEN r.days IS NOT NULL THEN r.first_due + ((r.cutoff-r.first_due)/r.days)*r.days
            ELSE LEAST((date_trunc('month',r.cutoff::timestamp)::date + r.day_of_month-1),
                       (date_trunc('month',r.cutoff::timestamp) + interval '1 month - 1 day')::date)
        END AS d
        FROM reminders r WHERE r.first_due <= r.cutoff
    ), latest AS (
        SELECT c.*, CASE WHEN d <= cutoff THEN d ELSE
          LEAST((date_trunc('month',d::timestamp) - interval '1 month')::date + day_of_month-1,
                date_trunc('month',d::timestamp)::date - 1)
          END AS deadline
        FROM candidate c
    ), windows AS (
        SELECT l.*, CASE WHEN days IS NOT NULL THEN deadline-days+1 ELSE
          LEAST((date_trunc('month',deadline::timestamp) - interval '1 month')::date + day_of_month-1,
                date_trunc('month',deadline::timestamp)::date - 1) + 1
          END AS window_start
        FROM latest l WHERE deadline >= first_due
          AND (skipped_through IS NULL OR skipped_through < deadline)
    ), missing AS (
        SELECT w.household_id, count(*)::int AS count
        FROM windows w
        WHERE CASE w.kind
            WHEN 'income' THEN NOT EXISTS (SELECT FROM income_optimizer.income_entries i WHERE i.person_id=w.person_id
                AND i.received_on BETWEEN w.window_start AND w.deadline
                AND (w.matching_note='' OR lower(btrim(i.source))=lower(w.matching_note)))
            WHEN 'expense' THEN NOT EXISTS (SELECT FROM income_optimizer.expense_entries e WHERE e.person_id=w.person_id
                AND e.paid_on BETWEEN w.window_start AND w.deadline
                AND (w.matching_note='' OR lower(btrim(e.description))=lower(w.matching_note)))
            WHEN 'mileage' THEN NOT EXISTS (SELECT FROM income_optimizer.mileage_weeks m WHERE m.person_id=w.person_id
                AND m.week_ending BETWEEN w.window_start AND w.deadline)
            ELSE false
        END
        GROUP BY w.household_id
    )
    INSERT INTO income_optimizer.reminder_sunday_checks(household_id,checked_for,missing_count)
    SELECT h.household_id, local_sunday, COALESCE(m.count,0)
    FROM (SELECT DISTINCT household_id FROM reminders) h
    LEFT JOIN missing m USING (household_id)
    ON CONFLICT (household_id) DO UPDATE
      SET checked_for=EXCLUDED.checked_for, missing_count=EXCLUDED.missing_count
      WHERE reminder_sunday_checks.checked_for < EXCLUDED.checked_for;
$$;
REVOKE ALL ON FUNCTION income_optimizer.run_sunday_reminder_check(date) FROM PUBLIC;
COMMIT;
