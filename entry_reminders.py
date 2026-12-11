"""Private, user-defined input deadlines; never infer a schedule from income."""
from calendar import monthrange
from datetime import date, timedelta

from psycopg import sql

from ledger_report import shift_month
from web_app import ENTRY_TABLES, InputError, day, key, label, person_in_household

CADENCES = {"weekly": 7, "biweekly": 14, "monthly": None}


def occurrence(anchor, cadence, index):
    if cadence != "monthly":
        return anchor + timedelta(days=CADENCES[cadence] * index)
    month = shift_month(anchor, index)
    return month.replace(day=min(anchor.day, monthrange(month.year, month.month)[1]))


def deadline_window(anchor, cadence, as_of):
    """Return most recent deadline at or before today, its start, and next deadline."""
    if as_of < anchor:
        return None, None, anchor
    count = ((as_of.year - anchor.year) * 12 + as_of.month - anchor.month
             if cadence == "monthly" else (as_of - anchor).days // CADENCES[cadence])
    due = occurrence(anchor, cadence, count)
    if due > as_of:
        count -= 1
        due = occurrence(anchor, cadence, count)
    return due, occurrence(anchor, cadence, count - 1) + timedelta(days=1), occurrence(anchor, cadence, count + 1)


def configured(conn):
    return conn.execute("SELECT to_regclass('income_optimizer.entry_reminders') IS NOT NULL AS present").fetchone()["present"]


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
    return conn.execute(sql.SQL("""
        SELECT EXISTS (SELECT FROM income_optimizer.{table} WHERE person_id=%s
            AND {dated} BETWEEN %s AND %s AND (%s='' OR lower(btrim({note}))=lower(%s))) AS found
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
        due, start, next_due = deadline_window(row["first_due"], row["cadence"], as_of)
        status = "upcoming"
        if due and (not row["skipped_through"] or row["skipped_through"] < due):
            if not matching_record(conn, row, start, due):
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
    return dict(enabled=True, reminders=result, sunday_check=sunday_check)


def create_reminder(conn, household, form):
    person = person_in_household(conn, form, household)
    title = label(form.get("label", ""), "a reminder name")
    if len(title) > 80:
        raise InputError("Use at most 80 characters for the reminder name.")
    kind, cadence = form.get("kind"), form.get("cadence")
    if kind not in (*ENTRY_TABLES, "mileage") or cadence not in CADENCES:
        raise InputError("Choose a record type and schedule.")
    due = day(form.get("first_due", ""))
    if not date(2000, 1, 1) <= due <= date(2099, 12, 31):
        raise InputError("Choose a deadline from 2000 through 2099.")
    matching = form.get("matching_note", "").strip() if kind != "mileage" else ""
    if len(matching) > 120 or "\0" in matching:
        raise InputError("Enter a valid source or description.")
    conn.execute("SELECT pg_advisory_xact_lock(%s::bigint)", (household,))
    count = conn.execute("""
        SELECT count(*) AS count FROM income_optimizer.entry_reminders r
        JOIN income_optimizer.people p ON p.id=r.person_id WHERE p.household_id=%s
    """, (household,)).fetchone()["count"]
    if count >= 20:
        raise InputError("Remove an existing reminder before adding another.")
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
