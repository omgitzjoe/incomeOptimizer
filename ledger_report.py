"""Shared PostgreSQL ledger report for Flask, Expo and the CLI."""


def report_rows(conn, household, start, end):
    rows = conn.execute("""
        WITH gig AS (
            SELECT i.person_id, sum(i.gig_gross) AS gig_gross,
                   sum(i.platform_fee) AS gig_fees,
                   sum(i.amount) FILTER (WHERE i.gig_gross IS NOT NULL) AS gig_deposits,
                   count(*) FILTER (WHERE i.gig_gross IS NULL) AS unclassified_gig_count
            FROM income_optimizer.income_entries i
            JOIN income_optimizer.people p ON p.id = i.person_id
            WHERE p.household_id = %s AND i.kind = 'gig' AND i.received_on BETWEEN %s AND %s
            GROUP BY i.person_id
        )
        SELECT h.*, g.gig_gross, g.gig_fees, g.gig_deposits,
               coalesce(g.unclassified_gig_count, 0) AS unclassified_gig_count
        FROM income_optimizer.household_report(%s::bigint, daterange(%s, %s, '[]')) h
        LEFT JOIN gig g ON g.person_id = h.person_id
        ORDER BY h.person_id
    """, (household, start, end, household, start, end)).fetchall()
    for row in rows:
        deposits = row["gig_deposits"]
        complete = deposits is not None and row["unclassified_gig_count"] == 0
        cash = deposits - row["other_work_spending"] if complete else None
        vehicle = row["actual_vehicle_estimate"]
        row["gig_cash_after_work_costs"] = cash
        row["gig_profit_estimate"] = cash - vehicle if cash is not None and vehicle is not None else None
    return rows
