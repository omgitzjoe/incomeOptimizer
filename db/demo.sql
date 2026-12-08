-- Fictional data. Load once into a disposable database initialized with schema.sql.
BEGIN;
LOCK TABLE income_optimizer.households IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM income_optimizer.households) THEN
        RAISE EXCEPTION 'Demo seed requires a fresh database with no households';
    END IF;
END
$$;
INSERT INTO income_optimizer.households (name) VALUES ('Demo Household'), ('Separate Demo Household');

INSERT INTO income_optimizer.people (household_id, name) VALUES
    (1, 'Demo Courier'), (1, 'Demo Designer'), (1, 'Demo Driver'),
    (1, 'Demo No Activity'), (2, 'Demo Outsider');

INSERT INTO income_optimizer.income_entries (person_id, received_on, kind, amount, source) VALUES
    (1, DATE '2026-01-01', 'paycheck', 1200, 'Example Employer'),
    (1, DATE '2026-12-31', 'paycheck', 300, 'Example Employer'),
    (1, DATE '2026-01-10', 'gig', 500, 'Example Delivery'),
    (1, DATE '2026-01-17', 'gig', 200, 'Example Delivery'),
    (1, DATE '2026-01-10', 'other', 75, 'Example Bonus'),
    (1, DATE '2025-12-31', 'gig', 999, 'Prior-period fixture'),
    (1, DATE '2027-01-01', 'gig', 999, 'Next-period fixture'),
    (2, DATE '2026-01-10', 'gig', 150, 'Example Design'),
    (3, DATE '2026-01-10', 'gig', 80, 'Example Delivery'),
    (5, DATE '2026-01-10', 'paycheck', 9000, 'Other household fixture');

INSERT INTO income_optimizer.expense_entries (person_id, paid_on, kind, amount, description) VALUES
    (1, DATE '2026-01-10', 'vehicle', 80, 'Example fuel'),
    (1, DATE '2026-01-17', 'vehicle', 40, 'Example service'),
    (1, DATE '2026-01-10', 'work', 25, 'Example supplies'),
    (2, DATE '2026-01-10', 'work', 40, 'Example software'),
    (3, DATE '2026-01-10', 'vehicle', 30, 'Vehicle spending without mileage');

INSERT INTO income_optimizer.mileage_weeks (person_id, week_ending, work_miles, total_miles) VALUES
    (1, DATE '2026-01-10', 60, 100),
    (1, DATE '2026-01-17', 40, 100),
    (3, DATE '2026-01-10', 0, 0);
COMMIT;
