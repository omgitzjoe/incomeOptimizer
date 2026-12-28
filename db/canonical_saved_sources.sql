-- Apply after expense_source_backfill.sql. Preserve ledger and reminder rows.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- Use one normalization rule for selectors, historical grouping, matching
-- and direct database writes. Explicit Unicode whitespace handles notably NBSP.
CREATE OR REPLACE FUNCTION income_optimizer.normalize_source(value text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog AS $$
    SELECT btrim(regexp_replace(translate(value,
      U&'\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF',
      repeat(' ',19)), '[[:space:]]+', ' ', 'g'));
$$;
-- This immutable, invoker-only helper reads no tables. Keep public execute
-- for local income_app logins with separately granted private schema usage.
GRANT EXECUTE ON FUNCTION income_optimizer.normalize_source(text) TO PUBLIC;
DO $$ BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname='income_cloud') THEN
        GRANT EXECUTE ON FUNCTION income_optimizer.normalize_source(text) TO income_cloud;
    END IF;
END $$;

-- Source tables have no row identifiers or incoming foreign keys. Collapse
-- redundant selection labels only; leave every monetary and reminder row intact.
LOCK TABLE income_optimizer.income_sources, income_optimizer.expense_tags IN ACCESS EXCLUSIVE MODE;
DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['income_sources','expense_tags'] LOOP
    EXECUTE format('DELETE FROM income_optimizer.%I WHERE income_optimizer.normalize_source(name) = ''''', tab);
    EXECUTE format($q$
      DELETE FROM income_optimizer.%I a USING income_optimizer.%I b
      WHERE a.household_id=b.household_id AND a.category=b.category
        AND lower(income_optimizer.normalize_source(a.name))=lower(income_optimizer.normalize_source(b.name))
        AND (a.name=income_optimizer.normalize_source(a.name), a.name COLLATE "C",a.ctid)
           < (b.name=income_optimizer.normalize_source(b.name), b.name COLLATE "C",b.ctid)
    $q$, tab, tab);
    EXECUTE format('UPDATE income_optimizer.%I SET name=income_optimizer.normalize_source(name)
      WHERE name<>income_optimizer.normalize_source(name)',tab);
  END LOOP;
END $$;

-- Existing structured income expectations become reusable source choices,
-- just as historical structured expense expectations already do.
INSERT INTO income_optimizer.income_sources(household_id,category,name)
SELECT DISTINCT ON (p.household_id,r.record_category,lower(income_optimizer.normalize_source(r.matching_note)))
  p.household_id,r.record_category,income_optimizer.normalize_source(r.matching_note)
FROM income_optimizer.entry_reminders r
JOIN income_optimizer.people p ON p.id=r.person_id
WHERE r.kind='income' AND r.record_category IN ('paycheck','gig','other')
  AND char_length(income_optimizer.normalize_source(r.matching_note)) BETWEEN 1 AND 120
ORDER BY p.household_id,r.record_category,lower(income_optimizer.normalize_source(r.matching_note)),r.id
ON CONFLICT (household_id,category,lower(name)) DO NOTHING;

-- Preserve the existing lower(name) indexes and ON CONFLICT target used
-- by older builds. Normalize before conflict detection, even for direct writes.
CREATE OR REPLACE FUNCTION income_optimizer.normalize_saved_source()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,income_optimizer AS $$
BEGIN
  NEW.name := income_optimizer.normalize_source(NEW.name);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION income_optimizer.normalize_saved_source() FROM PUBLIC;
CREATE OR REPLACE TRIGGER normalize_saved_source
BEFORE INSERT OR UPDATE OF name ON income_optimizer.income_sources
FOR EACH ROW EXECUTE FUNCTION income_optimizer.normalize_saved_source();
CREATE OR REPLACE TRIGGER normalize_saved_source
BEFORE INSERT OR UPDATE OF name ON income_optimizer.expense_tags
FOR EACH ROW EXECUTE FUNCTION income_optimizer.normalize_saved_source();

CREATE OR REPLACE FUNCTION income_optimizer.enforce_saved_income_source()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, income_optimizer
AS $$
DECLARE saved_name text;
BEGIN
    IF current_user <> 'income_cloud' THEN
        RETURN NEW;
    END IF;
    SELECT s.name INTO saved_name
    FROM income_optimizer.people p
    JOIN income_optimizer.income_sources s ON s.household_id=p.household_id
    WHERE p.id=NEW.person_id AND s.category=NEW.kind
      AND lower(s.name)=lower(income_optimizer.normalize_source(NEW.source));
    IF saved_name IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='23514',
            MESSAGE='Choose a saved income source or add it to your source list first.';
    END IF;
    NEW.source := saved_name;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION income_optimizer.enforce_saved_income_source() FROM PUBLIC;
CREATE OR REPLACE TRIGGER enforce_saved_income_source
BEFORE INSERT OR UPDATE OF person_id, kind, source ON income_optimizer.income_entries
FOR EACH ROW EXECUTE FUNCTION income_optimizer.enforce_saved_income_source();
CREATE OR REPLACE FUNCTION income_optimizer.enforce_saved_expense_source()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, income_optimizer
AS $$
DECLARE saved_name text;
BEGIN
    IF current_user <> 'income_cloud' THEN
        RETURN NEW;
    END IF;
    SELECT s.name INTO saved_name
    FROM income_optimizer.people p
    JOIN income_optimizer.expense_tags s ON s.household_id=p.household_id
    WHERE p.id=NEW.person_id AND s.category=NEW.kind
      AND lower(s.name)=lower(income_optimizer.normalize_source(NEW.tag));
    IF saved_name IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='23514',
          MESSAGE='Choose a saved expense source or add it to your source list first.';
    END IF;
    NEW.tag := saved_name;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION income_optimizer.enforce_saved_expense_source() FROM PUBLIC;
CREATE OR REPLACE TRIGGER enforce_saved_expense_source
BEFORE INSERT OR UPDATE ON income_optimizer.expense_entries
FOR EACH ROW EXECUTE FUNCTION income_optimizer.enforce_saved_expense_source();

CREATE OR REPLACE FUNCTION income_optimizer.enforce_saved_expense_expectation()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, income_optimizer
AS $$
DECLARE saved_name text;
BEGIN
    IF current_user <> 'income_cloud' OR NEW.kind <> 'expense'
       OR NEW.record_category IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT s.name INTO saved_name
    FROM income_optimizer.people p
    JOIN income_optimizer.expense_tags s ON s.household_id=p.household_id
    WHERE p.id=NEW.person_id AND s.category=NEW.record_category
      AND lower(s.name)=lower(income_optimizer.normalize_source(NEW.matching_note));
    IF saved_name IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='23514',
          MESSAGE='Choose a saved expense source or add it to your source list first.';
    END IF;
    NEW.matching_note := saved_name;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION income_optimizer.enforce_saved_expense_expectation() FROM PUBLIC;
CREATE OR REPLACE TRIGGER enforce_saved_expense_expectation
BEFORE INSERT OR UPDATE OF person_id, kind, record_category, matching_note ON income_optimizer.entry_reminders
FOR EACH ROW EXECUTE FUNCTION income_optimizer.enforce_saved_expense_expectation();
CREATE OR REPLACE FUNCTION income_optimizer.enforce_saved_income_expectation()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, income_optimizer
AS $$
DECLARE saved_name text;
BEGIN
    IF current_user <> 'income_cloud' OR NEW.kind <> 'income'
       OR NEW.record_category IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT s.name INTO saved_name
    FROM income_optimizer.people p
    JOIN income_optimizer.income_sources s ON s.household_id=p.household_id
    WHERE p.id=NEW.person_id AND s.category=NEW.record_category
      AND lower(s.name)=lower(income_optimizer.normalize_source(NEW.matching_note));
    IF saved_name IS NULL THEN
        RAISE EXCEPTION USING ERRCODE='23514',
          MESSAGE='Choose a saved income source or add it to your source list first.';
    END IF;
    NEW.matching_note := saved_name;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION income_optimizer.enforce_saved_income_expectation() FROM PUBLIC;
CREATE OR REPLACE TRIGGER enforce_saved_income_expectation
BEFORE INSERT OR UPDATE OF person_id, kind, record_category, matching_note ON income_optimizer.entry_reminders
FOR EACH ROW EXECUTE FUNCTION income_optimizer.enforce_saved_income_expectation();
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
                AND (CASE WHEN w.record_category IS NULL THEN (w.matching_note='' OR lower(income_optimizer.normalize_source(i.source))=lower(income_optimizer.normalize_source(w.matching_note)))
                     ELSE i.kind=w.record_category AND i.amount>0 AND lower(income_optimizer.normalize_source(i.source))=lower(income_optimizer.normalize_source(w.matching_note)) END))
            WHEN 'expense' THEN NOT EXISTS (SELECT FROM income_optimizer.expense_entries e WHERE e.person_id=w.person_id
                AND e.paid_on BETWEEN w.window_start AND w.deadline
                AND (CASE WHEN w.record_category IS NULL THEN (w.matching_note='' OR lower(income_optimizer.normalize_source(e.description))=lower(income_optimizer.normalize_source(w.matching_note)))
                     ELSE e.kind=w.record_category AND e.amount>0
                      AND lower(income_optimizer.normalize_source(coalesce(nullif(income_optimizer.normalize_source(e.tag),''),e.description)))=lower(income_optimizer.normalize_source(w.matching_note)) END))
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
