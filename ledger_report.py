"""Shared PostgreSQL ledger calculations for Flask, Expo and the CLI."""

from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP

CENT = Decimal(".01")


def rounded(value):
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


def business_use(work, total):
    return None if not total else rounded(Decimal(work) * 100 / total)


def report_rows(conn, household, start, end, rate=None):
    rows = conn.execute("""
        SELECT * FROM income_optimizer.household_report(%s::bigint, daterange(%s, %s, '[]'))
        ORDER BY person_id
    """, (household, start, end)).fetchall()
    return [calculate(row, rate) for row in rows]


def calculate(row, rate):
    row = row.copy()
    row["business_use_pct"] = business_use(row["work_miles"], row["total_miles"])
    if rate is None:
        vehicle = row["actual_vehicle_estimate"]
    elif row["total_miles"]:
        vehicle = rounded(row["work_miles"] * rate)
    else:
        vehicle = None if row["vehicle_spending"] else Decimal(0)
    row["vehicle_expenses"] = vehicle
    row["gross"] = row["paycheck_income"] + row["gig_income"] + row["other_income"]
    row["business_expenses"] = None if vehicle is None else row["other_work_spending"] + vehicle
    row["net"] = None if row["business_expenses"] is None else row["gross"] - row["business_expenses"]
    row["self_employment_net"] = None if row["business_expenses"] is None else row["gig_income"] - row["business_expenses"]
    return row


def totals(rows):
    return {
        field: None if any(row[field] is None for row in rows)
        else sum((row[field] for row in rows), Decimal(0))
        for field in ("gross", "business_expenses", "net")
    }


def shift_month(day, step):
    year, month = divmod(day.year * 12 + day.month - 1 + step, 12)
    return date(year, month + 1, 1)


def time_summary(conn, household, end, rate, today=None):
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
        grouped[row.pop("report_key")].append(calculate(row, rate))

    # A logged $0 or offsetting entries still belong in History. Check for records,
    # not nonzero totals, and use the same active people and date range as History.
    recorded_months = conn.execute("""
        WITH active_people AS (
            SELECT id FROM income_optimizer.people WHERE household_id = %s AND NOT archived
        ), recorded AS (
            SELECT i.received_on AS recorded_on FROM income_optimizer.income_entries i
            JOIN active_people p ON p.id = i.person_id WHERE i.received_on BETWEEN %s AND %s
            UNION ALL
            SELECT e.paid_on FROM income_optimizer.expense_entries e
            JOIN active_people p ON p.id = e.person_id WHERE e.paid_on BETWEEN %s AND %s
            UNION ALL
            SELECT m.week_ending FROM income_optimizer.mileage_weeks m
            JOIN active_people p ON p.id = m.person_id WHERE m.week_ending BETWEEN %s AND %s
        )
        SELECT DISTINCT date_trunc('month', recorded_on::timestamp)::date AS month FROM recorded
    """, (household, initial, as_of, initial, as_of, initial, as_of)).fetchall()
    months = [{"month": name, **totals(grouped[name])} for name in names]
    ytd = months[-as_of.month:]

    def average(items):
        return {field: None if value is None else rounded(value / len(items))
                for field, value in totals(items).items()}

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


def vehicle_comparison(rows, rate):
    def option(method_rate):
        calculated = [calculate(row, method_rate) for row in rows]
        return {
            **totals(calculated),
            "vehicle_expenses": None if any(r["vehicle_expenses"] is None for r in calculated)
            else sum((r["vehicle_expenses"] for r in calculated), Decimal(0)),
        }

    return {"actual": option(None), "mileage": None if rate is None else option(rate)}
