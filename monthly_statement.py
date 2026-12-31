"""A read-only, household-scoped printable month based on recorded entries."""

from datetime import timedelta
from decimal import Decimal

from ledger_report import shift_month
from monthly_details import month_window
from ledger_records import InputError


def get_month_statement(conn, household, month, as_of, owner=None):
    first, last = month_window(month, as_of)
    lookup = "SELECT 1 FROM income_optimizer.households WHERE id = %s"
    args = (household,)
    if owner is not None:
        lookup += " AND owner_id = %s"
        args += (owner,)
    if not conn.execute(lookup, args).fetchone():
        raise InputError("That household was not found.")

    # One statement: all breakdowns and totals see the same database snapshot.
    # Use the same pooled mileage ratio as ledger_report.calculate_rows.
    # A missing household total implies an
    # estimated zero vehicle deduction. Preserve recorded costs and person ownership.
    data = conn.execute("""
        WITH active_people AS (
            SELECT id FROM income_optimizer.people WHERE household_id = %(household)s AND NOT archived
        ), income AS (
            SELECT i.kind, coalesce(s.name, min(income_optimizer.normalize_source(i.source))) AS label, sum(i.amount)::text AS amount
            FROM income_optimizer.income_entries i JOIN active_people p ON i.person_id = p.id
            LEFT JOIN income_optimizer.income_sources s ON s.household_id=%(household)s
                AND s.category=i.kind AND lower(s.name)=lower(income_optimizer.normalize_source(i.source))
            WHERE i.received_on BETWEEN %(first)s AND %(last)s
            GROUP BY i.kind, lower(income_optimizer.normalize_source(i.source)), s.name
        ), expenses AS (
            SELECT e.kind, coalesce(s.name,min(nullif(income_optimizer.normalize_source(e.tag),''))) AS label, sum(e.amount)::text AS amount
            FROM income_optimizer.expense_entries e JOIN active_people p ON e.person_id = p.id
            LEFT JOIN income_optimizer.expense_tags s ON s.household_id=%(household)s
                AND s.category=e.kind AND lower(s.name)=lower(income_optimizer.normalize_source(e.tag))
            WHERE e.paid_on BETWEEN %(first)s AND %(last)s
            GROUP BY e.kind, lower(nullif(income_optimizer.normalize_source(e.tag),'')), s.name
        ), member_reports AS (
            SELECT r.*, sum(work_miles) OVER () AS household_work, sum(total_miles) OVER () AS household_total
            FROM income_optimizer.household_report(%(household)s::bigint, daterange(%(first)s, %(last)s, '[]')) r
        ), summary AS (
            SELECT coalesce(sum(paycheck_income + gig_income + other_income), 0) AS gross,
                   coalesce(sum(other_work_spending + coalesce(round(vehicle_spending * household_work / nullif(household_total, 0), 2), 0)), 0) AS business_expenses,
                   coalesce(bool_or(coalesce(household_total, 0) = 0 AND
                       (gig_income <> 0 OR vehicle_spending <> 0)), false) AS mileage_missing,
                   sum(work_miles) AS work_miles, sum(total_miles) AS total_miles
            FROM member_reports
        )
        SELECT s.*,
               coalesce((SELECT jsonb_agg(i ORDER BY i.kind, lower(i.label), i.label) FROM income i), '[]') AS income,
               coalesce((SELECT jsonb_agg(e ORDER BY e.kind, lower(e.label), e.label) FROM expenses e), '[]') AS expenses
        FROM summary s
    """, dict(household=household, first=first, last=last)).fetchone()
    gross, business_expenses = data["gross"], data["business_expenses"]
    return dict(
        **data, month=month, start=first, end=last,
        partial=last < shift_month(first, 1) - timedelta(days=1),
        recorded_expenses=sum((Decimal(item["amount"]) for item in data["expenses"]), Decimal(0)),
        net=gross - business_expenses,
    )
