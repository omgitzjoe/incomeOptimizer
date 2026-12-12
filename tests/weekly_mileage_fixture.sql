-- Load immediately before the rollup migration in the disposable Expo test DB.
DO $$
DECLARE
    household bigint;
    first_driver bigint;
    second_driver bigint;
BEGIN
    INSERT INTO income_optimizer.households (name) VALUES ('Weekly migration fixture') RETURNING id INTO household;
    INSERT INTO income_optimizer.people (household_id, name) VALUES (household, 'First driver') RETURNING id INTO first_driver;
    INSERT INTO income_optimizer.people (household_id, name) VALUES (household, 'Second driver') RETURNING id INTO second_driver;
    INSERT INTO income_optimizer.mileage_weeks (person_id, week_ending, vehicle, work_miles, total_miles) VALUES
        (first_driver, '2026-01-17', '', 20, 40),
        (first_driver, '2026-01-17', 'Pickup', 10.10, 30.30),
        (first_driver, '2026-01-17', 'Van', 30, 50),
        (second_driver, '2026-01-17', 'Pickup', 7.25, 20.75),
        (first_driver, '2026-01-10', 'Pickup', 0, 0);
END
$$;
