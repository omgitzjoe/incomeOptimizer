-- First migration: apply once to a new PostgreSQL database.
BEGIN;
CREATE SCHEMA income_optimizer;

CREATE TABLE income_optimizer.households (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL CHECK (btrim(name) <> '')
);

CREATE TABLE income_optimizer.people (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    household_id bigint NOT NULL REFERENCES income_optimizer.households(id),
    name text NOT NULL CHECK (btrim(name) <> '')
);
CREATE INDEX people_household_idx ON income_optimizer.people (household_id, id);

CREATE TABLE income_optimizer.income_entries (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    person_id bigint NOT NULL REFERENCES income_optimizer.people(id),
    received_on date NOT NULL CHECK (isfinite(received_on)),
    kind text NOT NULL CHECK (kind IN ('paycheck', 'gig', 'other')),
    amount numeric(14,2) NOT NULL,
    source text NOT NULL CHECK (btrim(source) <> ''),
    gig_gross numeric(14,2),
    platform_fee numeric(14,2),
    CONSTRAINT income_entries_amount_check CHECK (
        amount <> 'NaN'::numeric AND (amount <> 0 OR gig_gross IS NOT NULL)
    ),
    CONSTRAINT income_entries_gig_breakdown_check CHECK (
        (gig_gross IS NULL AND platform_fee IS NULL) OR (
            kind = 'gig' AND gig_gross IS NOT NULL AND platform_fee IS NOT NULL
            AND gig_gross <> 'NaN'::numeric AND platform_fee <> 'NaN'::numeric
            AND gig_gross > 0 AND platform_fee >= 0 AND platform_fee <= gig_gross
            AND amount = gig_gross - platform_fee
        )
    )
);
CREATE INDEX income_person_date_idx ON income_optimizer.income_entries (person_id, received_on);

CREATE TABLE income_optimizer.expense_entries (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    person_id bigint NOT NULL REFERENCES income_optimizer.people(id),
    paid_on date NOT NULL CHECK (isfinite(paid_on)),
    kind text NOT NULL CHECK (kind IN ('vehicle', 'work')),
    amount numeric(14,2) NOT NULL CHECK (amount <> 0 AND amount <> 'NaN'::numeric),
    description text NOT NULL CHECK (btrim(description) <> '')
);
CREATE INDEX expense_person_date_idx ON income_optimizer.expense_entries (person_id, paid_on);

-- Each row is one weekly odometer summary. Reports use the recorded week-ending date.
CREATE TABLE income_optimizer.mileage_weeks (
    person_id bigint NOT NULL REFERENCES income_optimizer.people(id),
    week_ending date NOT NULL CHECK (isfinite(week_ending)),
    work_miles numeric(12,2) NOT NULL,
    total_miles numeric(12,2) NOT NULL,
    PRIMARY KEY (person_id, week_ending),
    CHECK (work_miles >= 0 AND work_miles <= total_miles AND total_miles <> 'NaN'::numeric)
);

-- Aggregate each source independently so entries cannot multiply one another.
-- Use a bounded, nonempty daterange; PostgreSQL normalizes dates to [start, end).
CREATE FUNCTION income_optimizer.household_report(target_household bigint, report_period daterange)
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
        WHERE household_id = target_household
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

REVOKE EXECUTE ON FUNCTION income_optimizer.household_report(bigint, daterange) FROM PUBLIC;
COMMIT;
