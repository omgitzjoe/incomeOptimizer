-- Add vehicle labels to distinct weekly entries, preserving existing unassigned rows.
-- Apply after ledger_record_updates.sql when using the cloud setup.
BEGIN;
ALTER TABLE income_optimizer.mileage_weeks
    ADD COLUMN vehicle text NOT NULL DEFAULT ''
    CHECK (vehicle = btrim(vehicle) AND char_length(vehicle) <= 120),
    DROP CONSTRAINT mileage_weeks_pkey,
    ADD PRIMARY KEY (person_id, week_ending, vehicle);
CREATE UNIQUE INDEX mileage_one_per_driver_week_vehicle_ci
    ON income_optimizer.mileage_weeks (person_id, week_ending, lower(vehicle));

CREATE FUNCTION income_optimizer.guard_legacy_mileage_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
    -- Main still queryable by old previews, but their person/week-only writes
    -- must fail atomically rather than edit or delete labelled sibling rows.
    IF OLD.vehicle <> '' AND current_setting('income.mileage_record', true) IS DISTINCT FROM
        jsonb_build_array(OLD.person_id, OLD.week_ending, OLD.vehicle)::text THEN
        RAISE EXCEPTION 'Vehicle-specific mileage requires a current app version.'
            USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER guard_legacy_mileage_change
    BEFORE UPDATE OR DELETE ON income_optimizer.mileage_weeks
    FOR EACH ROW EXECUTE FUNCTION income_optimizer.guard_legacy_mileage_change();

DO $$ BEGIN
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'income_cloud') THEN
        GRANT UPDATE (vehicle) ON income_optimizer.mileage_weeks TO income_cloud;
    END IF;
END $$;
COMMIT;
