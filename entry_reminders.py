"""Private, user-defined input deadlines; never infer a schedule from income."""
from calendar import monthrange
from datetime import date, timedelta

from psycopg import sql

from ledger_report import shift_month
from ledger_records import ENTRY_TABLES, InputError, day, key, label, person_in_household

WEEK_STEPS = {"weekly": 7, "biweekly": 14}
MONTH_STEPS = {"monthly": 1, "quarterly": 3, "semiannual": 6, "yearly": 12}
CADENCES = WEEK_STEPS.keys() | MONTH_STEPS.keys()


def occurrence(anchor, cadence, index):
    if cadence in WEEK_STEPS:
        return anchor + timedelta(days=WEEK_STEPS[cadence] * index)
    month = shift_month(anchor, MONTH_STEPS[cadence] * index)
    return month.replace(day=min(anchor.day, monthrange(month.year, month.month)[1]))


def deadline_window(anchor, cadence, as_of):
    """Return most recent deadline at or before today, its start, and next deadline."""
    if as_of < anchor:
        return None, None, anchor
    if cadence in MONTH_STEPS:
        months = (as_of.year - anchor.year) * 12 + as_of.month - anchor.month
        count = months // MONTH_STEPS[cadence]
    else:
        count = (as_of - anchor).days // WEEK_STEPS[cadence]
    due = occurrence(anchor, cadence, count)
    if due > as_of:
        count -= 1
        due = occurrence(anchor, cadence, count)
    return due, occurrence(anchor, cadence, count - 1) + timedelta(days=1), occurrence(anchor, cadence, count + 1)


def sunday_on_or_before(value):
    return value - timedelta(days=(value.weekday() + 1) % 7)


def sunday_on_or_after(value):
    return value + timedelta(days=(6 - value.weekday()) % 7)


def sunday_lookback(row, as_of):
    """Weekly review, looking back one frequency interval from Sunday.

    The app can also recognize a real record logged after Sunday's cutoff.
    A dismissal suppresses checks for one complete frequency interval.
    """
    sunday = sunday_on_or_before(as_of)
    next_sunday = sunday + timedelta(days=7)
    if sunday < row["first_due"]:
        return None, None, row["first_due"]
    skipped = row["skipped_through"]
    if skipped:
        resume = sunday_on_or_after(occurrence(skipped, row["cadence"], 1))
        if sunday < resume:
            return None, None, resume
    return sunday, occurrence(sunday, row["cadence"], -1), next_sunday


def configured(conn):
    return conn.execute("SELECT to_regclass('income_optimizer.entry_reminders') IS NOT NULL AS present").fetchone()["present"]


def structured_configured(conn):
    return conn.execute("""
        SELECT EXISTS (SELECT FROM information_schema.columns
          WHERE table_schema='income_optimizer' AND table_name='entry_reminders'
            AND column_name='record_category') AS present
    """).fetchone()["present"]


def rolling_configured(conn):
    return conn.execute("""
        SELECT EXISTS (SELECT FROM information_schema.columns
          WHERE table_schema='income_optimizer' AND table_name='entry_reminders'
            AND column_name='rolling') AS present
    """).fetchone()["present"]


def require_household(conn, household):
    if not conn.execute("SELECT 1 FROM income_optimizer.households WHERE id=%s", (household,)).fetchone():
        raise InputError("That household was not found.")


def matching_record(conn, row, start, end):
    if row["kind"] == "mileage":
        return conn.execute("""
            SELECT EXISTS (SELECT FROM income_optimizer.mileage_weeks
            WHERE person_id=%s AND week_ending BETWEEN %s AND %s) AS found
        """, (row["person_id"], start, end)).fetchone()["found"]
    table, dated, note, _ = ENTRY_TABLES[row["kind"]]
    category = row.get("record_category")
    if category is not None:
        # Tags win. Untagged older expenses can still match their exact description.
        matching = sql.SQL("coalesce(nullif(income_optimizer.normalize_source(tag),''),description)") if row["kind"] == "expense" else sql.Identifier(note)
        return conn.execute(sql.SQL("""
            SELECT EXISTS (SELECT FROM income_optimizer.{table} WHERE person_id=%s
                AND {dated} BETWEEN %s AND %s AND kind=%s AND amount>0
                AND lower(income_optimizer.normalize_source({matching}))=lower(income_optimizer.normalize_source(%s))) AS found
        """).format(table=sql.Identifier(table), dated=sql.Identifier(dated), matching=matching),
            (row["person_id"], start, end, category, row["matching_note"])).fetchone()["found"]
    return conn.execute(sql.SQL("""
        SELECT EXISTS (SELECT FROM income_optimizer.{table} WHERE person_id=%s
            AND {dated} BETWEEN %s AND %s AND (%s='' OR lower(income_optimizer.normalize_source({note}))=lower(income_optimizer.normalize_source(%s)))) AS found
    """).format(table=sql.Identifier(table), dated=sql.Identifier(dated), note=sql.Identifier(note)),
        (row["person_id"], start, end, row["matching_note"], row["matching_note"])).fetchone()["found"]


def list_reminders(conn, household, as_of):
    require_household(conn, household)
    if not configured(conn):
        return dict(enabled=False, reminders=[])
    rows = conn.execute("""
        SELECT r.*, p.name AS person FROM income_optimizer.entry_reminders r
        JOIN income_optimizer.people p ON p.id=r.person_id
        WHERE p.household_id=%s AND NOT p.archived ORDER BY r.id
    """, (household,)).fetchall()
    result = []
    for row in rows:
        rolling = row.get("rolling", False)
        due, start, next_due = (sunday_lookback(row, as_of) if rolling
                                else deadline_window(row["first_due"], row["cadence"], as_of))
        status = "upcoming"
        if due and (rolling or not row["skipped_through"] or row["skipped_through"] < due):
            if not matching_record(conn, row, start, as_of if rolling else due):
                status, next_due = ("overdue" if due < as_of else "due_today"), due
        result.append(dict(row, status=status, due=next_due, open_due=due if status != "upcoming" else None))
    result.sort(key=lambda row: (row["status"] == "upcoming", row["due"], row["id"]))
    sunday_check = None
    if result and conn.execute("""
        SELECT to_regclass('income_optimizer.reminder_sunday_checks') IS NOT NULL AS present
    """).fetchone()["present"]:
        sunday_check = conn.execute("""
            SELECT checked_for, missing_count FROM income_optimizer.reminder_sunday_checks
            WHERE household_id=%s AND checked_for BETWEEN %s AND %s AND missing_count>0
        """, (household, as_of - timedelta(days=6), as_of)).fetchone()
    return dict(enabled=True, structured=structured_configured(conn), rolling=rolling_configured(conn), reminders=result, sunday_check=sunday_check)


def create_reminder(conn, household, form, as_of=None):
    person = person_in_household(conn, form, household)
    title = label(form.get("label", ""), "a reminder name")
    if len(title) > 80:
        raise InputError("Use at most 80 characters for the reminder name.")
    kind, cadence = form.get("kind"), form.get("cadence")
    if kind not in (*ENTRY_TABLES, "mileage") or cadence not in CADENCES:
        raise InputError("Choose a record type and schedule.")
    # Older API clients can still send a fixed first_due. New rule setup
    # has no expected date; the next Sunday (including today) is automatic.
    rolling = not form.get("first_due")
    if rolling and not rolling_configured(conn):
        raise InputError("Automatic Sunday checks are not available yet.")
    due = sunday_on_or_after(as_of or date.today()) if rolling else day(form["first_due"])
    if not date(2000, 1, 1) <= due <= date(2099, 12, 31):
        raise InputError("Choose a deadline from 2000 through 2099.")
    matching = form.get("matching_note", "").strip() if kind != "mileage" else ""
    if len(matching) > 120 or "\0" in matching:
        raise InputError("Enter a valid source or description.")
    category = form.get("record_category", "")
    if cadence in ("quarterly", "semiannual", "yearly") and not structured_configured(conn):
        raise InputError("Extended recurring schedules are not enabled yet.")
    if category:
        if kind == "mileage" or category not in ENTRY_TABLES[kind][3] or not matching:
            raise InputError("Choose a category and enter the expected source or tag.")
        if not structured_configured(conn):
            raise InputError("Expected source and tag matching is not available yet.")
    if rolling and kind != "mileage" and not category:
        raise InputError("Choose a category and enter the expected source or tag.")
    conn.execute("SELECT pg_advisory_xact_lock(%s::bigint)", (household,))
    if rolling and conn.execute("""
        SELECT 1 FROM income_optimizer.entry_reminders
        WHERE person_id=%s AND kind=%s AND record_category IS NOT DISTINCT FROM %s
          AND lower(income_optimizer.normalize_source(matching_note))=lower(income_optimizer.normalize_source(%s)) AND cadence=%s AND rolling
    """, (person, kind, category or None, matching, cadence)).fetchone():
        return
    if not rolling and category and conn.execute("""
        SELECT 1 FROM income_optimizer.entry_reminders
        WHERE person_id=%s AND kind=%s AND record_category=%s AND lower(income_optimizer.normalize_source(matching_note))=lower(income_optimizer.normalize_source(%s))
          AND cadence=%s AND first_due=%s
    """, (person, kind, category, matching, cadence, due)).fetchone():
        return
    if not rolling and kind == "mileage" and conn.execute("""
        SELECT 1 FROM income_optimizer.entry_reminders
        WHERE person_id=%s AND kind='mileage' AND cadence=%s AND first_due=%s
    """, (person, cadence, due)).fetchone():
        return
    count = conn.execute("""
        SELECT count(*) AS count FROM income_optimizer.entry_reminders r
        JOIN income_optimizer.people p ON p.id=r.person_id WHERE p.household_id=%s
    """, (household,)).fetchone()["count"]
    if count >= 20:
        raise InputError("Remove an existing reminder before adding another.")
    if rolling:
        conn.execute("""
            INSERT INTO income_optimizer.entry_reminders(person_id,label,kind,matching_note,cadence,first_due,record_category,rolling)
            VALUES (%s,%s,%s,%s,%s,%s,%s,true)
        """, (person, title, kind, matching, cadence, due, category or None))
    elif category:
        conn.execute("""
            INSERT INTO income_optimizer.entry_reminders(person_id,label,kind,matching_note,cadence,first_due,record_category)
            VALUES (%s,%s,%s,%s,%s,%s,%s)
        """, (person, title, kind, matching, cadence, due, category))
    else:
        conn.execute("""
            INSERT INTO income_optimizer.entry_reminders(person_id,label,kind,matching_note,cadence,first_due)
            VALUES (%s,%s,%s,%s,%s,%s)
        """, (person, title, kind, matching, cadence, due))


def change_reminder(conn, household, reminder, action, form, as_of):
    reminder = key(reminder)
    if action == "skip":
        selected = next((row for row in list_reminders(conn, household, as_of)["reminders"]
                         if row["id"] == reminder), None)
        if selected is None or selected["open_due"] != day(form.get("due", "")):
            raise InputError("That deadline has changed. Refresh your reminders.")
        result = conn.execute("""
            UPDATE income_optimizer.entry_reminders r SET skipped_through=%s
            FROM income_optimizer.people p WHERE p.id=r.person_id AND p.household_id=%s AND NOT p.archived AND r.id=%s
        """, (selected["open_due"], household, reminder))
    else:
        if form.get("confirm") != "yes":
            raise InputError("Confirm that you want to remove the reminder.")
        result = conn.execute("""
            DELETE FROM income_optimizer.entry_reminders r USING income_optimizer.people p
            WHERE p.id=r.person_id AND p.household_id=%s AND NOT p.archived AND r.id=%s
        """, (household, reminder))
    if result.rowcount != 1:
        raise InputError("That reminder was not found in this household.")
