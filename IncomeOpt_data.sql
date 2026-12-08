-- Fictional demo fixtures only. Run once after the schema in a disposable demo DB.
-- Dates are relative to the server's year because the CLI shows current-year totals.
START TRANSACTION;
SET @y = MAKEDATE(YEAR(CURRENT_DATE), 1);

INSERT INTO users (user_id, first_name, last_name, household_size) VALUES
    (1, 'Demo', 'Courier', 1),
    (2, 'Demo', 'Designer', 2),
    (3, 'Demo', 'NoActivity', 3);

INSERT INTO paycheck_employed (payment, pay_date, employer, user_id) VALUES
    (1200.00, @y, 'Example Employer', 1),
    (300.00, @y, 'Example Employer', 1);

INSERT INTO self_employed (payment, payment_date, platform, user_id) VALUES
    (500.00, @y, 'Example Delivery', 1),
    (200.00, @y, 'Example Delivery', 1),
    (150.00, @y, 'Example Design', 2),
    (999.00, @y - INTERVAL 1 DAY, 'Example Prior-Year Job', 1);

INSERT INTO other_income (payment, payment_date, source, user_id) VALUES
    (75.00, @y, 'Example Bonus', 1);

INSERT INTO mileage (work_miles, total_miles, mileage_week, user_id) VALUES
    (60.00, 100.00, @y, 1),
    (40.00, 100.00, @y, 1),
    (0.00, 0.00, @y, 3);

INSERT INTO actual_veh_expenses (expense_amount, expense_date, description, user_id) VALUES
    (80.00, @y, 'Example fuel', 1),
    (40.00, @y, 'Example maintenance', 1);

INSERT INTO other_work_expenses (amount, `date`, description, user_id) VALUES
    (25.00, @y, 'Example supplies', 1),
    (40.00, @y, 'Example software', 2);

-- Made-up numbers for testing comparisons; not official Medicaid limits.
INSERT INTO income_limits_medicaid (household_size, monthly_limit) VALUES
    (1, 200.00),
    (2, 210.00);
COMMIT;
