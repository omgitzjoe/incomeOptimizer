-- Apply after expected_entry_matching.sql. Switch existing expectations to
-- Sunday lookbacks; preserve cadence, matching fields and any prior dismissal.
-- Old API clients can still supply an explicit first_due for fixed-date rules.
BEGIN;
ALTER TABLE income_optimizer.entry_reminders ADD COLUMN rolling boolean NOT NULL DEFAULT false;
DO $$ BEGIN
    IF EXISTS (SELECT FROM information_schema.columns WHERE table_schema='income_optimizer'
        AND table_name='households' AND column_name='owner_id') THEN
        GRANT INSERT (rolling) ON income_optimizer.entry_reminders TO income_cloud;
    END IF;
END $$;
UPDATE income_optimizer.entry_reminders
SET rolling=true, first_due=LEAST(first_due,
    (now() AT TIME ZONE 'America/Denver')::date
      + ((7 - EXTRACT(DOW FROM now() AT TIME ZONE 'America/Denver')::int) % 7))
WHERE NOT rolling;

CREATE OR REPLACE FUNCTION income_optimizer.run_sunday_reminder_check(local_sunday date)
RETURNS void LANGUAGE sql SET search_path = pg_catalog AS $$
    WITH reminders AS (
        SELECT r.*, p.household_id, local_sunday - 1 AS cutoff,
            CASE r.cadence WHEN 'weekly' THEN 7 WHEN 'biweekly' THEN 14 END AS days,
            CASE r.cadence WHEN 'monthly' THEN 1 WHEN 'quarterly' THEN 3
                WHEN 'semiannual' THEN 6 WHEN 'yearly' THEN 12 END AS months,
            EXTRACT(DAY FROM r.first_due)::int AS day_of_month
        FROM income_optimizer.entry_reminders r
        JOIN income_optimizer.people p ON p.id=r.person_id
        WHERE EXTRACT(ISODOW FROM local_sunday)=7 AND NOT p.archived
    ), period_month AS (
        SELECT r.*, CASE WHEN r.months IS NOT NULL THEN
            (date_trunc('month',r.first_due::timestamp) + make_interval(months => r.months * (
              ((EXTRACT(YEAR FROM r.cutoff)::int - EXTRACT(YEAR FROM r.first_due)::int)*12
                + EXTRACT(MONTH FROM r.cutoff)::int - EXTRACT(MONTH FROM r.first_due)::int) / r.months
            )))::date END AS cycle_month
        FROM reminders r WHERE NOT r.rolling AND r.first_due <= r.cutoff
    ), candidate AS (
        SELECT r.*, CASE
            WHEN r.days IS NOT NULL THEN r.first_due + ((r.cutoff-r.first_due)/r.days)*r.days
            ELSE LEAST(cycle_month + day_of_month-1, (cycle_month + interval '1 month - 1 day')::date)
        END AS d FROM period_month r
    ), due_month AS (
        SELECT c.*, CASE WHEN d <= cutoff THEN cycle_month
              ELSE (cycle_month - make_interval(months => c.months))::date END AS deadline_month
        FROM candidate c
    ), latest AS (
        SELECT c.*, CASE WHEN days IS NOT NULL THEN d
            ELSE LEAST(deadline_month + day_of_month-1, (deadline_month + interval '1 month - 1 day')::date)
        END AS deadline
        FROM due_month c
    ), windows AS (
        SELECT person_id, household_id, kind, record_category, matching_note, deadline,
          CASE WHEN days IS NOT NULL THEN deadline-days+1 ELSE
            LEAST((deadline_month - make_interval(months => l.months))::date + day_of_month-1,
                  (deadline_month - make_interval(months => l.months) + interval '1 month - 1 day')::date) + 1
          END AS window_start
        FROM latest l WHERE deadline >= first_due
          AND (skipped_through IS NULL OR skipped_through < deadline)
        UNION ALL
        SELECT person_id, household_id, kind, record_category, matching_note, cutoff AS deadline,
          CASE WHEN days IS NOT NULL THEN local_sunday-days
            ELSE (local_sunday - make_interval(months => months))::date END AS window_start
        FROM reminders
        WHERE rolling AND first_due <= local_sunday
          AND (skipped_through IS NULL OR local_sunday >= CASE
            WHEN days IS NOT NULL THEN skipped_through + days
            ELSE (skipped_through + make_interval(months => months))::date END)
    ), missing AS (
        SELECT w.household_id, count(*)::int AS count
        FROM windows w
        WHERE CASE w.kind
            WHEN 'income' THEN NOT EXISTS (SELECT FROM income_optimizer.income_entries i WHERE i.person_id=w.person_id
                AND i.received_on BETWEEN w.window_start AND w.deadline
                AND (CASE WHEN w.record_category IS NULL THEN (w.matching_note='' OR lower(btrim(i.source))=lower(w.matching_note))
                     ELSE i.kind=w.record_category AND i.amount>0 AND lower(btrim(i.source))=lower(w.matching_note) END))
            WHEN 'expense' THEN NOT EXISTS (SELECT FROM income_optimizer.expense_entries e WHERE e.person_id=w.person_id
                AND e.paid_on BETWEEN w.window_start AND w.deadline
                AND (CASE WHEN w.record_category IS NULL THEN (w.matching_note='' OR lower(btrim(e.description))=lower(w.matching_note))
                     ELSE e.kind=w.record_category AND e.amount>0
                      AND lower(btrim(coalesce(nullif(btrim(e.tag),''),e.description)))=lower(w.matching_note) END))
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
