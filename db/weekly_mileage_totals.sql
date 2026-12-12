-- Apply after mileage_vehicle_labels.sql. Preserve both mileage amounts and
-- the original person/week boundaries; retire vehicle labels atomically.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE income_optimizer.mileage_weeks IN ACCESS EXCLUSIVE MODE;

ALTER TABLE income_optimizer.mileage_weeks
    ALTER COLUMN work_miles TYPE numeric(14,2),
    ALTER COLUMN total_miles TYPE numeric(14,2);

-- Old hosted previews must not change a combined row using a stale form.
-- Keep the always-empty column so old reports can still read safely.
ALTER TABLE income_optimizer.mileage_weeks DISABLE TRIGGER guard_legacy_mileage_change;
CREATE TEMP TABLE weekly_mileage_rollup ON COMMIT DROP AS
    SELECT person_id, week_ending, sum(work_miles) AS work_miles, sum(total_miles) AS total_miles
    FROM income_optimizer.mileage_weeks
    WHERE (person_id, week_ending) IN (
        SELECT person_id, week_ending FROM income_optimizer.mileage_weeks WHERE vehicle <> ''
    )
    GROUP BY person_id, week_ending;

INSERT INTO income_optimizer.mileage_weeks (person_id, week_ending, work_miles, total_miles)
SELECT person_id, week_ending, work_miles, total_miles FROM weekly_mileage_rollup
ON CONFLICT (person_id, week_ending, vehicle) DO UPDATE
    SET work_miles=EXCLUDED.work_miles, total_miles=EXCLUDED.total_miles;

DELETE FROM income_optimizer.mileage_weeks WHERE vehicle <> '';
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_temp.weekly_mileage_rollup r
        LEFT JOIN income_optimizer.mileage_weeks m USING (person_id, week_ending)
        WHERE (r.work_miles, r.total_miles) IS DISTINCT FROM (m.work_miles, m.total_miles)
    ) THEN
        RAISE EXCEPTION 'Weekly mileage rollup did not preserve totals';
    END IF;
END;
$$;

ALTER TABLE income_optimizer.mileage_weeks
    ADD CONSTRAINT mileage_vehicle_retired CHECK (vehicle = '');
ALTER TABLE income_optimizer.mileage_weeks DROP CONSTRAINT mileage_weeks_pkey,
    ADD PRIMARY KEY (person_id, week_ending);
DROP INDEX income_optimizer.mileage_one_per_driver_week_vehicle_ci;

CREATE OR REPLACE FUNCTION income_optimizer.guard_legacy_mileage_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    IF current_user = 'income_cloud' AND current_setting('income.weekly_mileage', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Mileage changes require the current preview.' USING ERRCODE = '23514',
            CONSTRAINT = 'mileage_preview_version';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER guard_legacy_mileage_change ON income_optimizer.mileage_weeks;
CREATE TRIGGER guard_legacy_mileage_change BEFORE INSERT OR UPDATE OR DELETE ON income_optimizer.mileage_weeks
    FOR EACH ROW EXECUTE FUNCTION income_optimizer.guard_legacy_mileage_change();
COMMIT;
