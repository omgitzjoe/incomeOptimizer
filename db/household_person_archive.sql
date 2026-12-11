-- Run after sunday_reminder_check.sql (and cloud_auth.sql for hosted ledgers).
BEGIN;
ALTER TABLE income_optimizer.people ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;

-- Only the household owner can archive or restore; this role cannot delete people,
-- move them between households, or edit their names through this migration.
DO $$
BEGIN
    IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='income_optimizer'
                AND table_name='households' AND column_name='owner_id') THEN
        DROP POLICY IF EXISTS archive_person_owner ON income_optimizer.people;
        CREATE POLICY archive_person_owner ON income_optimizer.people AS RESTRICTIVE FOR UPDATE TO income_cloud
            USING (household_id IN (SELECT id FROM income_optimizer.households
                WHERE owner_id=(SELECT nullif(current_setting('income.user_id',true),'')::uuid)))
            WITH CHECK (household_id IN (SELECT id FROM income_optimizer.households
                WHERE owner_id=(SELECT nullif(current_setting('income.user_id',true),'')::uuid)));
        GRANT UPDATE (archived) ON income_optimizer.people TO income_cloud;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION income_optimizer.household_report(target_household bigint, report_period daterange)
RETURNS TABLE (
    person_id bigint,
    person_name text,
    paycheck_income numeric,
    gig_income numeric,
    other_income numeric,
    vehicle_spending numeric,
    other_work_spending numeric,
    work_miles numeric,
    total_miles numeric,
    actual_vehicle_estimate numeric,
    net_gig_estimate numeric
)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog
AS $$
    WITH selected AS (
        SELECT id, name FROM income_optimizer.people
        WHERE household_id = target_household AND NOT archived
          AND NOT isempty(report_period)
          AND isfinite(lower(report_period)) AND isfinite(upper(report_period))
    ), income AS (
        SELECT i.person_id,
               sum(i.amount) FILTER (WHERE i.kind = 'paycheck') AS pay,
               sum(i.amount) FILTER (WHERE i.kind = 'gig') AS gig,
               sum(i.amount) FILTER (WHERE i.kind = 'other') AS other
        FROM income_optimizer.income_entries AS i
        JOIN selected AS p ON p.id = i.person_id
        WHERE i.received_on >= lower(report_period) AND i.received_on < upper(report_period)
        GROUP BY i.person_id
    ), expenses AS (
        SELECT e.person_id,
               sum(e.amount) FILTER (WHERE e.kind = 'vehicle') AS vehicle,
               sum(e.amount) FILTER (WHERE e.kind = 'work') AS work
        FROM income_optimizer.expense_entries AS e
        JOIN selected AS p ON p.id = e.person_id
        WHERE e.paid_on >= lower(report_period) AND e.paid_on < upper(report_period)
        GROUP BY e.person_id
    ), miles AS (
        SELECT m.person_id, sum(m.work_miles) AS work, sum(m.total_miles) AS total
        FROM income_optimizer.mileage_weeks AS m
        JOIN selected AS p ON p.id = m.person_id
        WHERE m.week_ending >= lower(report_period) AND m.week_ending < upper(report_period)
        GROUP BY m.person_id
    ), totals AS (
        SELECT p.id, p.name, coalesce(i.pay, 0) AS pay, coalesce(i.gig, 0) AS gig,
               coalesce(i.other, 0) AS other, coalesce(e.vehicle, 0) AS vehicle,
               coalesce(e.work, 0) AS work, m.work AS work_miles, m.total AS total_miles
        FROM selected AS p
        LEFT JOIN income AS i ON i.person_id = p.id
        LEFT JOIN expenses AS e ON e.person_id = p.id
        LEFT JOIN miles AS m ON m.person_id = p.id
    ), estimates AS (
        SELECT *,
               CASE WHEN vehicle = 0 THEN 0
                    ELSE round(vehicle * work_miles / nullif(total_miles, 0), 2)
               END AS allocated_vehicle
        FROM totals
    )
    SELECT id, name, pay, gig, other, vehicle, work, work_miles, total_miles,
           allocated_vehicle, gig - work - allocated_vehicle
    FROM estimates
    ORDER BY id;
$$;

CREATE OR REPLACE FUNCTION income_optimizer.run_sunday_reminder_check(local_sunday date)
RETURNS void LANGUAGE sql SET search_path = pg_catalog AS $$
    WITH reminders AS (
        SELECT r.*, p.household_id, local_sunday - 1 AS cutoff,
            CASE r.cadence WHEN 'weekly' THEN 7 WHEN 'biweekly' THEN 14 END AS days,
            EXTRACT(DAY FROM r.first_due)::int AS day_of_month
        FROM income_optimizer.entry_reminders r
        JOIN income_optimizer.people p ON p.id=r.person_id
        WHERE EXTRACT(ISODOW FROM local_sunday)=7 AND NOT p.archived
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
COMMIT;
