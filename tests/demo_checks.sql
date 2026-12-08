-- Run after db/demo.sql on a fresh disposable database. All assertions must pass.
BEGIN;
DO $$
DECLARE
    period daterange := '[2026-01-01,2027-01-01)';
    courier record;
    designer record;
    driver record;
    inactive record;
BEGIN
    SELECT * INTO STRICT courier FROM income_optimizer.household_report(1, period) WHERE person_id = 1;
    SELECT * INTO STRICT designer FROM income_optimizer.household_report(1, period) WHERE person_id = 2;
    SELECT * INTO STRICT driver FROM income_optimizer.household_report(1, period) WHERE person_id = 3;
    SELECT * INTO STRICT inactive FROM income_optimizer.household_report(1, period) WHERE person_id = 4;

    IF (SELECT count(*) FROM income_optimizer.household_report(1, period)) <> 4 OR
       (SELECT count(*) FROM income_optimizer.household_report(2, period)) <> 1 THEN
        RAISE EXCEPTION 'Wrong household scope';
    END IF;
    IF (courier.paycheck_income, courier.gig_income, courier.other_income,
        courier.actual_vehicle_estimate, courier.net_gig_estimate, courier.work_miles,
        courier.total_miles) IS DISTINCT FROM (1500::numeric, 700::numeric, 75::numeric,
        60::numeric, 615::numeric, 100::numeric, 200::numeric) THEN
        RAISE EXCEPTION 'Wrong income, mileage, or expense totals';
    END IF;
    IF (designer.actual_vehicle_estimate, designer.net_gig_estimate) IS DISTINCT FROM (0::numeric, 110::numeric)
       OR designer.total_miles IS NOT NULL THEN
        RAISE EXCEPTION 'No-mileage report lost valid nonvehicle spending';
    END IF;
    IF driver.vehicle_spending IS DISTINCT FROM 30 OR driver.actual_vehicle_estimate IS NOT NULL
       OR driver.net_gig_estimate IS NOT NULL THEN
        RAISE EXCEPTION 'Missing mileage should not silently become zero deductible costs';
    END IF;
    IF inactive.gig_income IS DISTINCT FROM 0 OR inactive.net_gig_estimate IS DISTINCT FROM 0 THEN
        RAISE EXCEPTION 'No-activity person did not receive zero totals';
    END IF;
    IF (SELECT gig_income FROM income_optimizer.household_report(1, '[2025-12-31,2026-01-01)')
        WHERE person_id = 1) IS DISTINCT FROM 999 THEN
        RAISE EXCEPTION 'Historical date range did not work';
    END IF;
    IF (SELECT paycheck_income FROM income_optimizer.household_report(1, '[2026-12-31,2026-12-31]')
        WHERE person_id = 1) IS DISTINCT FROM 300 THEN
        RAISE EXCEPTION 'Inclusive one-day report did not work';
    END IF;
    IF EXISTS (SELECT FROM income_optimizer.household_report(1, 'empty')) THEN
        RAISE EXCEPTION 'An empty period returned records';
    END IF;
    BEGIN
        INSERT INTO income_optimizer.mileage_weeks VALUES (1, '2026-02-01', 20, 10);
        RAISE EXCEPTION 'Invalid mileage was accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO income_optimizer.mileage_weeks VALUES (1, '2026-01-10', 50, 100);
        RAISE EXCEPTION 'Duplicate mileage week was accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO income_optimizer.income_entries (person_id, received_on, kind, amount, source)
        VALUES (999, '2026-01-01', 'gig', 100, 'Invalid person');
        RAISE EXCEPTION 'Income for a nonexistent person was accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
END
$$;
ROLLBACK;
