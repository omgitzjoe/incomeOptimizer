"""Read-only spreadsheet view of recorded money and miles, grouped by ISO week."""

from datetime import date, timedelta
from web_app import InputError

PAGE_SIZE = 40

_RECORDS = """
WITH people AS (
    SELECT id, name FROM income_optimizer.people
    WHERE household_id=%(household)s AND NOT archived
      AND (%(person)s::bigint IS NULL OR id=%(person)s)
), records AS (
    SELECT i.received_on AS day, p.id AS person_id, p.name AS person, 'income' AS type,
        i.kind, i.source AS label, i.amount, NULL::numeric AS work_miles, NULL::numeric AS total_miles, i.id AS entry_id
    FROM income_optimizer.income_entries i JOIN people p ON p.id=i.person_id
    WHERE i.received_on >= %(first)s AND i.received_on < %(until)s
    UNION ALL
    SELECT e.paid_on, p.id, p.name, 'expense', e.kind,
        concat_ws(' · ', nullif(e.tag,''), nullif(e.description,'')), e.amount, NULL, NULL, e.id
    FROM income_optimizer.expense_entries e JOIN people p ON p.id=e.person_id
    WHERE e.paid_on >= %(first)s AND e.paid_on < %(until)s
    UNION ALL
    SELECT m.week_ending, p.id, p.name, 'mileage', 'mileage', '', NULL, m.work_miles, m.total_miles, 0
    FROM income_optimizer.mileage_weeks m JOIN people p ON p.id=m.person_id
    WHERE m.week_ending >= %(first)s AND m.week_ending < %(until)s
)
"""


def get_weekly_sheet(conn, household, person, year, week=None, offset=0, owner=None):
    # The owner condition is explicit in cloud mode, in addition to RLS.
    lookup = "SELECT 1 FROM income_optimizer.households WHERE id=%s"
    scope = (household,)
    if owner is not None:
        lookup += " AND owner_id=%s"
        scope += (owner,)
    if not conn.execute(lookup, scope).fetchone():
        raise InputError("That household was not found.")
    if person is not None and not conn.execute("""
        SELECT 1 FROM income_optimizer.people WHERE id=%s AND household_id=%s AND NOT archived
    """, (person, household)).fetchone():
        raise InputError("Choose an active person in this household.")
    first = date.fromisocalendar(year, 1, 1)
    until = date.fromisocalendar(year + 1, 1, 1)
    if week is not None and (week.weekday() != 0 or not first <= week < until):
        raise InputError("Choose a week in this spreadsheet year.")
    args = dict(household=household, person=person, first=first, until=until)
    if week is not None:
        args.update(first=week, until=week + timedelta(days=7), limit=PAGE_SIZE + 1, offset=offset)
        rows = conn.execute(_RECORDS + """
            SELECT day, person_id, person, type, kind, label, amount, work_miles, total_miles
            FROM records ORDER BY day, type, person_id, entry_id LIMIT %(limit)s OFFSET %(offset)s
        """, args).fetchall()
        return dict(records=rows[:PAGE_SIZE], next_offset=offset + PAGE_SIZE if len(rows) > PAGE_SIZE else None)
    rows = conn.execute(_RECORDS + """
        SELECT date_trunc('week', day::timestamp)::date AS week,
            sum(amount) FILTER (WHERE type='income' AND kind='paycheck') AS paycheck,
            sum(amount) FILTER (WHERE type='income' AND kind='gig') AS gig,
            sum(amount) FILTER (WHERE type='income' AND kind='other') AS other,
            sum(amount) FILTER (WHERE type='income') AS gross,
            sum(amount) FILTER (WHERE type='expense') AS expenses,
            sum(work_miles) AS work_miles, sum(total_miles) AS total_miles
        FROM records GROUP BY 1 ORDER BY 1 DESC
    """, args).fetchall()
    return dict(weeks=rows)
