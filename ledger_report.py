"""Shared PostgreSQL ledger calculations for Flask, Expo and the CLI."""

from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP

CENT = Decimal(".01")
ZERO = Decimal("0.00")
MONEY_FIELDS = ("gross", "business_expenses", "net")


def rounded(value):
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def business_use(work, total):
    return None if not total else rounded(Decimal(work) * 100 / total)


def report_rows(conn, household, start, end, rate=None):
    rows = conn.execute("""
        SELECT * FROM income_optimizer.household_report(%s::bigint, daterange(%s, %s, '[]'))
        ORDER BY person_id
    """, (household, start, end)).fetchall()
    return calculate_rows(rows, rate)


def mileage_basis(rows):
    """Return combined mileage for active members in a single report period."""
    recorded = [row for row in rows if row["total_miles"] is not None]
    if not recorded:
        return None, None
    return (sum((row["work_miles"] for row in recorded), ZERO),
            sum((row["total_miles"] for row in recorded), ZERO))


def calculate_rows(rows, rate):
    rows = list(rows)
    household_work, household_total = mileage_basis(rows)
    return [calculate(row, rate, household_work, household_total) for row in rows]


def calculate(row, rate, household_work, household_total):
    row = row.copy()
    row["business_use_pct"] = business_use(row["work_miles"], row["total_miles"])
    # Mileage may be logged by one member for the whole household. Actual
    # expenses use the pooled work/total ratio once for each recorded cost.
    # Standard mileage belongs to the person who recorded the miles; never
    # copy the shared mileage to each member or multiply the deduction.
    row["mileage_missing"] = not household_total and bool(
        row["gig_income"] or row["vehicle_spending"])
    actual = (rounded(row["vehicle_spending"] * household_work / household_total)
              if household_total else None if row["vehicle_spending"] else ZERO)
    # Keep the older report fields aligned with the shared actual-method
    # estimate as well as the selected-method fields used by current clients.
    row["actual_vehicle_estimate"] = actual
    row["net_gig_estimate"] = (row["gig_income"] - row["other_work_spending"] - actual
                               if actual is not None else None)
    if rate is None:
        vehicle = actual or ZERO
    elif household_total:
        vehicle = rounded((row["work_miles"] or ZERO) * rate)
    else:
        vehicle = ZERO
    row["vehicle_expenses"] = vehicle
    row["gross"] = row["paycheck_income"] + row["gig_income"] + row["other_income"]
    row["business_expenses"] = row["other_work_spending"] + vehicle
    row["net"] = row["gross"] - row["business_expenses"]
    row["self_employment_net"] = row["gig_income"] - row["business_expenses"]
    return row


def totals(rows):
    return {
        **{field: sum((row[field] for row in rows), ZERO) for field in MONEY_FIELDS},
        "mileage_missing": any(row["mileage_missing"] for row in rows),
    }


def shift_month(day, step):
    year, month = divmod(day.year * 12 + day.month - 1 + step, 12)
    return date(year, month + 1, 1)


def time_summary(conn, household, end, rate, today=None, benefits=None):
    # Don't dilute an in-progress year's averages with future months.
    today = today or date.today()
    as_of = min(end, today)
    jan = date(as_of.year, 1, 1)
    month = as_of.replace(day=1)
    initial = min(jan, shift_month(month, -3))
    periods = []
    first = initial
    while first <= month:
        last = as_of if first == month else shift_month(first, 1) - timedelta(days=1)
        periods.append((first.isoformat()[:7], first, last))
        if first == month:
            break
        first = shift_month(first, 1)
    grouped = {name: [] for name, _, _ in periods}
    names, starts, ends = map(list, zip(*periods))
    records = conn.execute("""
        SELECT p.name AS report_key, h.*
        FROM unnest(%s::text[], %s::date[], %s::date[]) AS p(name, first, last)
        CROSS JOIN LATERAL income_optimizer.household_report(
            %s::bigint, daterange(p.first, p.last, '[]')
        ) h
    """, (names, starts, ends, household)).fetchall()
    for row in records:
        grouped[row.pop("report_key")].append(row)

    # A logged $0 or offsetting entries still belong in History. Check for records,
    # not nonzero totals, and use the same active people and date range as History.
    recorded_months = conn.execute("""
        WITH active_people AS (
            SELECT id FROM income_optimizer.people WHERE household_id = %s AND NOT archived
        ), recorded AS (
            SELECT i.received_on AS recorded_on, true AS is_income FROM income_optimizer.income_entries i
            JOIN active_people p ON p.id = i.person_id WHERE i.received_on BETWEEN %s AND %s
            UNION ALL
            SELECT e.paid_on, false FROM income_optimizer.expense_entries e
            JOIN active_people p ON p.id = e.person_id WHERE e.paid_on BETWEEN %s AND %s
            UNION ALL
            SELECT m.week_ending, false FROM income_optimizer.mileage_weeks m
            JOIN active_people p ON p.id = m.person_id WHERE m.week_ending BETWEEN %s AND %s
        )
        SELECT date_trunc('month', recorded_on::timestamp)::date AS month, bool_or(is_income) AS has_income
        FROM recorded GROUP BY 1
    """, (household, initial, as_of, initial, as_of, initial, as_of)).fetchall()
    income_months = {row["month"].isoformat()[:7]: row["has_income"] for row in recorded_months}
    months = []
    for name, first, last in periods:
        calculated = calculate_rows(grouped[name], rate)
        item = {"month": name, **totals(calculated)}
        if benefits and name in income_months:
            actual = calculated if rate is None else calculate_rows(grouped[name], None)
            item["benefits"] = benefits(first, last, first == today.replace(day=1), actual, income_months[name])
        months.append(item)
    ytd = months[-as_of.month:]

    def average(items):
        combined = totals(items)
        result = {**{field: rounded(combined[field] / len(items)) for field in MONEY_FIELDS},
                  "mileage_missing": combined["mileage_missing"]}
        if combined["mileage_missing"]:
            result["mileage_missing_months"] = [item["month"] for item in items if item["mileage_missing"]]
        return result

    current = months[-1]
    previous = months[-2]
    ongoing_month = current["month"] if month == today.replace(day=1) else None
    partial_month = current["month"] if as_of < shift_month(month, 1) - timedelta(days=1) else None
    return dict(
        as_of=as_of.isoformat(), monthly=months, previous_month=previous,
        history_months=sorted(row["month"].isoformat()[:7] for row in recorded_months),
        ongoing_month=ongoing_month, partial_month=partial_month,
        trailing_average=average(months[-4:-1]), year_to_date_average=average(ytd),
    )


def vehicle_comparison(rows, rate, *, applied_rate):
    """Compare methods, reusing the rows already calculated for the selected method."""
    def option(method_rate):
        calculated = rows if method_rate == applied_rate else calculate_rows(rows, method_rate)
        return {
            **totals(calculated),
            "vehicle_expenses": sum((r["vehicle_expenses"] for r in calculated), ZERO),
        }

    return {"actual": option(None), "mileage": None if rate is None else option(rate)}
