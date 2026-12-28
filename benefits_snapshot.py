"""Conservative two-month ledger comparison. Not an eligibility calculation."""
from datetime import date, timedelta
from decimal import Decimal

from ledger_report import report_rows, shift_month
from medicaid_limits import compare_monthly_income

ZERO = Decimal(0)


def snapshot(conn, household, state, size, today=None):
    today = today or date.today()
    current = today.replace(day=1)
    previous = shift_month(current, -1)
    periods = []
    for start, end, ongoing in ((previous, current - timedelta(days=1), False), (current, today, True)):
        month = start.isoformat()[:7]
        limit = compare_monthly_income(state, "adult_expansion", month, size, "")
        estimated = None
        mileage_missing = False
        reason = limit["reason"]
        if limit["monthly_limit"] is not None:
            counts = conn.execute("""
                SELECT count(*) AS entries
                FROM income_optimizer.income_entries i
                JOIN income_optimizer.people p ON p.id = i.person_id
                WHERE p.household_id = %s AND NOT p.archived AND i.received_on BETWEEN %s AND %s
            """, (household, start, end)).fetchone()
            if not counts["entries"]:
                reason = "no_income_records"
            else:
                rows = report_rows(conn, household, start, end)
                mileage_missing = any(row["mileage_missing"] for row in rows)
                if any(row["self_employment_net"] < ZERO for row in rows):
                    # Do not assume that an apparent business loss offsets another person's or source's income.
                    reason = "review_business_loss"
                else:
                    estimated = sum((row["paycheck_income"] + row["self_employment_net"] + row["other_income"]
                                     for row in rows), ZERO)
                    if estimated < ZERO:
                        estimated = None
                        reason = "review_negative_income"
        if estimated is not None:
            comparison = compare_monthly_income(state, "adult_expansion", month, size, f"{estimated:.2f}")
        else:
            comparison = dict(limit, reason=reason)
        below = (Decimal(comparison["monthly_limit"]) - estimated
                 if comparison["status"] == "under_limit" else None)
        periods.append(dict(comparison, as_of=end.isoformat(), ongoing=ongoing,
                            mileage_missing=mileage_missing,
                            amount_below=f"{below:.2f}" if below is not None else None))
    return periods
