"""Read-only spreadsheet view of recorded money and miles, grouped by ISO week."""

from datetime import date, timedelta
from decimal import Decimal
from psycopg import sql
from ledger_records import ENTRY_TABLES, InputError

PAGE_SIZE = 40

_RECORDS = """
WITH people AS (
    SELECT id, name FROM income_optimizer.people
    WHERE household_id=%(household)s AND NOT archived
      AND (%(person)s::bigint IS NULL OR id=%(person)s)
), records AS (
    SELECT i.received_on AS day, p.id AS person_id, p.name AS person, 'income' AS type,
        i.kind, i.source AS label, i.amount, NULL::numeric AS work_miles, NULL::numeric AS total_miles, i.id AS entry_id,
        nullif(income_optimizer.normalize_source(i.source), '') AS source_label
    FROM income_optimizer.income_entries i JOIN people p ON p.id=i.person_id
    WHERE i.received_on >= %(first)s AND i.received_on < %(until)s
    UNION ALL
    SELECT e.paid_on, p.id, p.name, 'expense', e.kind,
        concat_ws(' · ', nullif(e.tag,''), nullif(e.description,'')), e.amount, NULL, NULL, e.id,
        coalesce(nullif(income_optimizer.normalize_source(e.tag), ''), nullif(income_optimizer.normalize_source(e.description), ''))
    FROM income_optimizer.expense_entries e JOIN people p ON p.id=e.person_id
    WHERE e.paid_on >= %(first)s AND e.paid_on < %(until)s
    UNION ALL
    SELECT m.week_ending, p.id, p.name, 'mileage', 'mileage', '', NULL, m.work_miles, m.total_miles, 0, NULL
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
        , weekly AS (
            SELECT date_trunc('week', day::timestamp)::date AS week,
                sum(amount) FILTER (WHERE type='income' AND kind='paycheck') AS paycheck,
                sum(amount) FILTER (WHERE type='income' AND kind='gig') AS gig,
                sum(amount) FILTER (WHERE type='income' AND kind='other') AS other,
                sum(amount) FILTER (WHERE type='income') AS gross,
                sum(amount) FILTER (WHERE type='expense') AS expenses,
                sum(work_miles) AS work_miles, sum(total_miles) AS total_miles
            FROM records GROUP BY 1
        ), sources AS (
            SELECT date_trunc('week', day::timestamp)::date AS week, type, kind,
                lower(source_label) AS source,
                (array_agg(source_label ORDER BY day DESC, entry_id DESC))[1] AS label,
                sum(amount) AS amount
            FROM records WHERE type IN ('income', 'expense')
            GROUP BY 1, type, kind, lower(source_label)
        ), details AS (
            SELECT week, jsonb_agg(jsonb_build_object('type', type, 'kind', kind,
                'source', source, 'label', label, 'amount', amount::text)
                ORDER BY type, kind, source) AS groups
            FROM sources GROUP BY week
        )
        SELECT w.*, coalesce(d.groups, '[]'::jsonb) AS groups
        FROM weekly w LEFT JOIN details d USING (week) ORDER BY week DESC
    """, args).fetchall()
    # Use one statement for both the summary and source breakdown so the
    # subtotals always reconcile. Only recorded groups are returned, and a
    # recorded net-zero amount remains distinct from an absent week (dash).
    breakdown = _sheet_breakdown(rows)
    return dict(weeks=rows, breakdown=breakdown)


def _sheet_breakdown(rows):
    columns = {"income": {}, "expense": {}}
    category_order = {"income": ("paycheck", "gig", "other"), "expense": ("vehicle", "work")}
    fallback = {"income": "Unspecified source", "expense": "Untagged expense"}
    totals = {"income": None, "expense": None}

    def add(column, week, amount):
        column["total"] += amount
        column["amounts"][week] = column["amounts"].get(week, Decimal("0.00")) + amount

    for row in rows:
        week = row["week"].isoformat()
        for group in row.pop("groups"):
            record_type, category, source = group["type"], group["kind"], group["source"]
            amount = Decimal(group["amount"])
            totals[record_type] = (totals[record_type] or Decimal("0.00")) + amount
            category_column = columns[record_type].setdefault((category, True, None), dict(
                category=category, subtotal=True, source=None, label=None,
                amounts={}, total=Decimal("0.00")))
            source_column = columns[record_type].setdefault((category, False, source), dict(
                category=category, subtotal=False, source=source,
                label=group["label"] or fallback[record_type], amounts={}, total=Decimal("0.00")))
            add(category_column, week, amount)
            add(source_column, week, amount)

    return {**{record_type: sorted(items.values(), key=lambda c: (
                    category_order[record_type].index(c["category"]),
                    not c["subtotal"], c["source"] or ""))
                for record_type, items in columns.items()}, "totals": totals}


def recent_source_weeks(conn, household, kind, as_of, week=None, category=None, source=None,
                        offset=0, owner=None):
    """Last 13 ISO weeks: exact sums for a source and paged entries on demand."""
    if kind not in ENTRY_TABLES or not 2000 <= as_of.year <= 2099:
        raise InputError("Choose a valid record type and date.")
    lookup = "SELECT 1 FROM income_optimizer.households WHERE id=%s"
    params = (household,)
    if owner is not None:
        lookup += " AND owner_id=%s"
        params += (owner,)
    if not conn.execute(lookup, params).fetchone():
        raise InputError("That household was not found.")

    latest = as_of - timedelta(days=as_of.weekday())
    first = latest - timedelta(weeks=12)
    if week is not None and (week.weekday() != 0 or not first <= week <= latest):
        raise InputError("Choose a week in the recent period.")
    table, dated, note, categories = ENTRY_TABLES[kind]
    if week is not None and (category not in categories or not source or len(source) > 120):
        raise InputError("Choose a source in this period.")

    # The SQL normalization is used for both summary and drill-down so a
    # case/spacing variation cannot disappear from totals or detail.
    label_expr = sql.SQL("coalesce(nullif(income_optimizer.normalize_source(e.tag),''), e.description)") if kind == "expense" else sql.SQL("e.source")
    fallback = "Untagged expense" if kind == "expense" else "Unspecified source"
    tag_field = sql.SQL(", e.tag") if kind == "expense" else sql.SQL("")
    cte = sql.SQL("""
        WITH entries AS (
            SELECT e.id, e.{dated} AS entry_date, e.{note} AS note, e.kind, e.amount,
                p.name AS person{tag_field}, date_trunc('week', e.{dated}::timestamp)::date AS week,
                coalesce(nullif(income_optimizer.normalize_source({label}),''), %(fallback)s) AS display_label
            FROM income_optimizer.{table} e
            JOIN income_optimizer.people p ON p.id=e.person_id
            WHERE p.household_id=%(household)s AND NOT p.archived
              AND e.{dated} BETWEEN %(first)s AND %(end)s
        ), grouped AS (
            SELECT *, lower(display_label) AS source FROM entries
        )
    """).format(dated=sql.Identifier(dated), note=sql.Identifier(note), table=sql.Identifier(table),
                tag_field=tag_field, label=label_expr)
    args = dict(household=household, first=first, end=as_of, fallback=fallback)
    if week is not None:
        args.update(week=week, category=category, source=source, offset=offset, limit=PAGE_SIZE+1)
        rows = conn.execute(cte + sql.SQL("""
            SELECT id, entry_date, note, kind, amount, person{tag_field}
            FROM grouped WHERE week=%(week)s AND kind=%(category)s AND source=%(source)s
            ORDER BY entry_date DESC, id DESC LIMIT %(limit)s OFFSET %(offset)s
        """).format(tag_field=sql.SQL(", tag") if kind == "expense" else sql.SQL("")), args).fetchall()
        return dict(records=rows[:PAGE_SIZE], next_offset=offset + PAGE_SIZE if len(rows)>PAGE_SIZE else None)

    rows = conn.execute(cte + sql.SQL("""
        SELECT week, kind, source,
            (array_agg(display_label ORDER BY entry_date DESC,id DESC))[1] AS label,
            sum(amount) AS total, count(*)::int AS count
        FROM grouped GROUP BY week,kind,source ORDER BY week DESC, lower(source),kind
    """), args).fetchall()
    weeks = [latest - timedelta(weeks=index) for index in range(13)]
    groups = {}
    for row in rows:
        group = groups.setdefault((row["kind"], row["source"]), dict(
            category=row["kind"], source=row["source"], label=row["label"],
            total=Decimal("0.00"), count=0, by_week={},
        ))
        group["total"] += row["total"]
        group["count"] += row["count"]
        group["by_week"][row["week"]] = dict(week=row["week"], total=row["total"], count=row["count"])
    # Saved sources and active recurring definitions must remain visible
    # even when they have no recent records at all.
    source_table = "income_sources" if kind == "income" else "expense_tags"
    labels = conn.execute(sql.SQL("""
        WITH names AS (
            SELECT category, name FROM income_optimizer.{source_table}
            WHERE household_id=%s
            UNION
            SELECT r.record_category, r.matching_note FROM income_optimizer.entry_reminders r
            JOIN income_optimizer.people p ON p.id=r.person_id
            WHERE p.household_id=%s AND NOT p.archived AND r.kind=%s
              AND r.record_category IS NOT NULL AND btrim(r.matching_note)<>''
        )
        SELECT category, income_optimizer.normalize_source(name) AS label,
            lower(income_optimizer.normalize_source(name)) AS source
        FROM names ORDER BY source,category,label
    """).format(source_table=sql.Identifier(source_table)), (household, household, kind)).fetchall()
    for row in labels:
        groups.setdefault((row["category"], row["source"]), dict(
            category=row["category"], source=row["source"], label=row["label"],
            total=Decimal("0.00"), count=0, by_week={},
        ))
    for group in groups.values():
        by_week = group.pop("by_week")
        group["weeks"] = [by_week.get(w, dict(week=w, total=Decimal("0.00"), count=0)) for w in weeks]
    return dict(start=first, end=as_of, groups=list(groups.values()))
