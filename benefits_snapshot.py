"""Conservative ledger comparisons. Not eligibility calculations."""
from datetime import date, timedelta
import hashlib
import json
from decimal import Decimal

from ledger_report import report_rows, shift_month
from medicaid_limits import compare_monthly_income

ZERO = Decimal(0)


def period_comparison(state, size, start, end, ongoing, rows, has_income, dismissals=None):
    """Use actual-expense estimates and never assume a member's loss offsets wages."""
    month = start.isoformat()[:7]
    limit = compare_monthly_income(state, "adult_expansion", month, size, "")
    estimated = None
    mileage_missing = False
    loss_members = []
    review_estimate = None
    reason = limit["reason"]
    if limit["monthly_limit"] is not None:
        if not has_income:
            reason = "no_income_records"
        else:
            mileage_missing = any(row["mileage_missing"] for row in rows)
            loss_members = [
                {"person_id": row["person_id"], "person_name": row["person_name"]}
                for row in rows if row["self_employment_net"] < ZERO
            ]
            if loss_members:
                reason = "review_business_loss"
                # Show a conservative reference comparison separately from the
                # unresolved eligibility review. Never apply an uncertain loss
                # to another member’s wages or other income.
                provisional = sum((row["paycheck_income"] + max(ZERO, row["self_employment_net"]) + row["other_income"]
                                   for row in rows), ZERO)
                if provisional >= ZERO:
                    review_estimate = compare_monthly_income(state, "adult_expansion", month, size, f"{provisional:.2f}")
                    review_estimate["amount_below"] = (
                        f"{Decimal(review_estimate['monthly_limit']) - provisional:.2f}"
                        if review_estimate["status"] == "under_limit" else None
                    )
            else:
                estimated = sum((row["paycheck_income"] + row["self_employment_net"] + row["other_income"]
                                 for row in rows), ZERO)
                if estimated < ZERO:
                    estimated = None
                    reason = "review_negative_income"
    comparison = (compare_monthly_income(state, "adult_expansion", month, size, f"{estimated:.2f}")
                  if estimated is not None else dict(limit, reason=reason))
    below = (Decimal(comparison["monthly_limit"]) - estimated
             if comparison["status"] == "under_limit" else None)
    alerts = []
    if dismissals is not None:
        def alert(kind, detail=None):
            key = month + ":" + kind
            token = hashlib.sha256(json.dumps([key, detail], separators=(",", ":")).encode()).hexdigest()
            alerts.append(dict(kind=kind, token=token, dismissed=dismissals.get(key) == token))
        if loss_members:
            # A changed affected member or loss amount is a new issue. Do not
            # include today's date, unrelated wages, names or personal data.
            alert("business_loss", sorted((row["person_id"], f"{row['self_employment_net']:.2f}")
                                          for row in rows if row["self_employment_net"] < ZERO))
        if mileage_missing or reason == "missing_vehicle_mileage":
            alert("mileage")
        if reason == "no_income_records":
            alert("income")
        if reason == "review_negative_income":
            alert("negative_income")
    return dict(comparison, **({"review_alerts": alerts} if dismissals is not None else {}), as_of=end.isoformat(), ongoing=ongoing, mileage_missing=mileage_missing,
                loss_members=loss_members, review_estimate=review_estimate, amount_below=f"{below:.2f}" if below is not None else None)


def snapshot(conn, household, state, size, today=None, dismissals=None):
    today = today or date.today()
    current = today.replace(day=1)
    previous = shift_month(current, -1)
    periods = []
    for start, end, ongoing in ((previous, current - timedelta(days=1), False), (current, today, True)):
        counts = conn.execute("""
            SELECT count(*) AS entries
            FROM income_optimizer.income_entries i
            JOIN income_optimizer.people p ON p.id = i.person_id
            WHERE p.household_id = %s AND NOT p.archived AND i.received_on BETWEEN %s AND %s
        """, (household, start, end)).fetchone()
        rows = report_rows(conn, household, start, end) if counts["entries"] else []
        periods.append(period_comparison(state, size, start, end, ongoing, rows, bool(counts["entries"]), dismissals))
    return periods
