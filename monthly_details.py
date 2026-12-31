"""Bounded, household-scoped history for the requested report month."""
from datetime import date, timedelta
import re

from psycopg import sql
from ledger_report import business_use, shift_month
from ledger_records import ENTRY_TABLES, InputError

PAGE_SIZE = 25


def month_window(month, as_of):
    if not re.fullmatch(r"[0-9]{4}-(?:0[1-9]|1[0-2])", month):
        raise InputError("Choose a valid month.")
    first = date.fromisoformat(month + "-01") if month[:4] != "0000" else None
    as_of = min(date.today(), as_of)
    if first is None or first > as_of or first < min(as_of.replace(month=1, day=1), shift_month(as_of, -3)):
        raise InputError("Choose a month in this report.")
    return first, min(as_of, shift_month(first, 1) - timedelta(days=1))


def get_month(conn, household, month, as_of, kind, offset, *, person=None, business_only=False):
    first, last = month_window(month, as_of)
    if not conn.execute("SELECT 1 FROM income_optimizer.households WHERE id = %s", (household,)).fetchone():
        raise InputError("That household was not found.")
    parameters = (household, first, last, person, person, PAGE_SIZE + 1, offset)
    if kind == "mileage":
        rows = conn.execute("""
            SELECT p.id AS person_id, p.name AS person, m.week_ending, m.work_miles, m.total_miles
            FROM income_optimizer.mileage_weeks m JOIN income_optimizer.people p ON p.id = m.person_id
            WHERE p.household_id = %s AND NOT p.archived AND m.week_ending BETWEEN %s AND %s
            AND (%s::bigint IS NULL OR p.id = %s)
            ORDER BY m.week_ending DESC, p.id LIMIT %s OFFSET %s
        """, parameters).fetchall()
        for row in rows:
            row["business_use_pct"] = business_use(row["work_miles"], row["total_miles"])
    else:
        table, dated, note, _ = ENTRY_TABLES[kind]
        rows = conn.execute(sql.SQL("""
            SELECT e.id, e.{dated} AS entry_date, e.{note} AS note, e.kind, e.amount, p.name AS person{tag_field}
            FROM income_optimizer.{table} e JOIN income_optimizer.people p ON p.id = e.person_id
            WHERE p.household_id = %s AND NOT p.archived AND e.{dated} BETWEEN %s AND %s
            AND (%s::bigint IS NULL OR p.id = %s) {business_filter}
            ORDER BY e.{dated} DESC, e.id DESC LIMIT %s OFFSET %s
        """).format(table=sql.Identifier(table), dated=sql.Identifier(dated), note=sql.Identifier(note),
                    tag_field=sql.SQL(", e.tag" if kind == "expense" else ""),
                    business_filter=sql.SQL("AND e.kind = 'gig'" if business_only else "")),
            parameters).fetchall()
    return dict(records=rows[:PAGE_SIZE], next_offset=offset + PAGE_SIZE if len(rows) > PAGE_SIZE else None)
