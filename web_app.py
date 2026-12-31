"""A private, local browser interface for the PostgreSQL ledger."""

from datetime import date
from decimal import Decimal, InvalidOperation
import hmac
import os
import re
import secrets

from flask import Flask, abort, flash, redirect, render_template, request, session, url_for
import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from waitress import serve

from ledger_report import mileage_basis, business_use, report_rows, time_summary, totals, vehicle_comparison

INCOME = {"paycheck": "Paycheck (W-2)", "gig": "Self-employment", "other": "Other income"}
EXPENSES = {"vehicle": "Vehicle", "work": "Other business expense"}
ENTRY_TABLES = {
    "income": ("income_entries", "received_on", "source", INCOME),
    "expense": ("expense_entries", "paid_on", "description", EXPENSES),
}


class InputError(ValueError):
    pass


class PossibleDuplicateExpense(Exception):
    pass


class DuplicateMileageWeek(InputError):
    pass


def day(value):
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise InputError("Enter a valid date.") from exc


def key(value):
    if not re.fullmatch(r"[0-9]{1,19}", value) or not 0 < int(value) < 2**63:
        raise InputError("Choose a valid household or person.")
    return int(value)


def label(value, name):
    cleaned = value.strip()
    if not cleaned or len(cleaned) > 120 or "\0" in cleaned:
        raise InputError(f"Enter {name} (1 to 120 characters).")
    return cleaned


def decimal_value(value, name, limit, allow_negative=False, scale=2):
    if not re.fullmatch(rf"-?(?:[0-9]{{1,12}}(?:\.[0-9]{{1,{scale}}})?|\.[0-9]{{1,{scale}}})", value):
        raise InputError(f"Enter {name} with up to {scale} decimal places.")
    try:
        number = Decimal(value)
    except InvalidOperation as exc:
        raise InputError(f"Enter a valid {name}.") from exc
    if abs(number) >= limit or (number < 0 and not allow_negative):
        raise InputError(f"Enter a valid {name}.")
    return number


def connection():
    return psycopg.connect(connect_timeout=4, row_factory=dict_row)


def money(value):
    return "Unavailable" if value is None else f"${value:,.2f}"


def report_period(args):
    today = date.today()
    start = day(args.get("start", date(today.year, 1, 1).isoformat()))
    end = day(args.get("end", today.isoformat()))
    if end.year < 2 or end.year > 9998 or start > end:
        raise InputError("End date must be on or after the start date.")
    method = args.get("vehicle_method", "actual")
    if method not in ("actual", "mileage"):
        raise InputError("Choose a vehicle expense method.")
    rate = None
    raw_rate = args.get("rate", "").strip()
    if raw_rate or method == "mileage":
        rate = decimal_value(raw_rate, "mileage rate", 1000, scale=4)
        if rate <= 0:
            raise InputError("Enter a mileage rate greater than zero.")
    return start, end, method, rate


def recent_entries(conn, household, kind):
    table, dated, note, _ = ENTRY_TABLES[kind]
    return conn.execute(
        sql.SQL("""
            SELECT e.id, e.{dated} AS entry_date, e.{note} AS note, e.kind, e.amount,
                   p.name AS person{tag_field}
            FROM income_optimizer.{table} AS e
            JOIN income_optimizer.people AS p ON p.id = e.person_id
            WHERE p.household_id = %s AND NOT p.archived
            ORDER BY e.{dated} DESC, e.id DESC LIMIT 25
        """).format(table=sql.Identifier(table), dated=sql.Identifier(dated), note=sql.Identifier(note),
                    tag_field=sql.SQL(", e.tag" if kind == "expense" else "")),
        (household,),
    ).fetchall()


def dashboard_data(conn, chosen, start, end, method, rate, *, owner=None, benefits=None):
    query = "SELECT id, name FROM income_optimizer.households"
    households = conn.execute(query + " WHERE owner_id=%s ORDER BY id", (owner,)).fetchall() if owner is not None else conn.execute(query + " ORDER BY id").fetchall()
    if not households:
        return {"households": []}
    selected = next((h for h in households if h["id"] == chosen), None) if chosen else households[0]
    if selected is None:
        raise InputError("That household was not found.")
    household = selected["id"]
    applied_rate = rate if method == "mileage" else None
    rows = report_rows(conn, household, start, end, applied_rate)
    mileage = conn.execute("""
        SELECT p.id AS person_id, p.name AS person, m.week_ending, m.work_miles, m.total_miles
        FROM income_optimizer.mileage_weeks AS m
        JOIN income_optimizer.people AS p ON p.id = m.person_id
        WHERE p.household_id = %s AND NOT p.archived ORDER BY m.week_ending DESC, p.id LIMIT 25
    """, (household,)).fetchall()
    for row in mileage:
        row["business_use_pct"] = business_use(row["work_miles"], row["total_miles"])
    household_work, household_total = mileage_basis(rows)
    return dict(
        households=households, selected=selected, rows=rows, mileage=mileage,
        household_work_miles=household_work, household_total_miles=household_total,
        household_business_use_pct=business_use(household_work, household_total),
        income=recent_entries(conn, household, "income"),
        expenses=recent_entries(conn, household, "expense"),
        vehicle_comparison=vehicle_comparison(rows, rate),
        **totals(rows), **time_summary(conn, household, end, applied_rate, benefits=benefits),
    )


def person_in_household(conn, form, household):
    person = key(form.get("person", ""))
    row = conn.execute(
        "SELECT 1 FROM income_optimizer.people WHERE id = %s AND household_id = %s AND NOT archived",
        (person, household),
    ).fetchone()
    if not row:
        raise InputError("Choose a person in this household.")
    return person


def mileage_fields(form):
    work = decimal_value(form.get("work_miles", ""), "work miles", 10**12)
    total = decimal_value(form.get("total_miles", ""), "total miles", 10**12)
    if work > total:
        raise InputError("Work miles cannot be greater than total miles.")
    return day(form.get("date", "")), work, total


def entry_fields(form, choices, *, tagged=False):
    category = form.get("category")
    if category not in choices:
        raise InputError("Choose a valid category.")
    if form.get("gig_gross") or form.get("platform_fee"):
        raise InputError("Enter one recorded self-employment amount without a fee breakdown.")
    amount = decimal_value(form.get("amount", ""), "amount", 10**12, allow_negative=True)
    if not amount:
        raise InputError("Enter a nonzero amount.")
    note = form.get("note", "")
    return day(form.get("date", "")), category, amount, (
        "" if tagged and not note.strip() else label(note, "a source or description")
    )


def expense_tag(form):
    tag = form.get("tag", "").strip()
    return label(tag, "an expense tag") if tag else None


def prepare_weekly_mileage_write(conn, form):
    if form.get("vehicle", "").strip() or form.get("original_vehicle", "").strip():
        raise InputError("Mileage is now combined by person and week. Refresh before making changes.")
    # Marks a request that understands combined weekly records; grants no access.
    conn.execute("SELECT set_config('income.weekly_mileage', 'on', true)")


def check_mileage_week(conn, person, week_ending, original_date=None):
    # The spreadsheet and record model both use Monday–Sunday weeks.
    # Serialize changes for this person, so simultaneous submissions with
    # different dates cannot both pass the check. Do not rewrite stored dates.
    conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
                 (f"income_optimizer:mileage:{person}",))
    if original_date is not None and not conn.execute("""
        SELECT 1 FROM income_optimizer.mileage_weeks
        WHERE person_id=%s AND week_ending=%s
    """, (person, original_date)).fetchone():
        raise InputError("That record was not found in this household.")
    if original_date == week_ending:
        # Existing historical duplicates can still be corrected or removed.
        return
    if conn.execute("""
        SELECT 1 FROM income_optimizer.mileage_weeks
        WHERE person_id=%s
          AND week_ending >= date_trunc('week', %s::date::timestamp)::date
          AND week_ending < date_trunc('week', %s::date::timestamp)::date + 7
          AND week_ending IS DISTINCT FROM %s::date
        LIMIT 1
    """, (person, week_ending, week_ending, original_date)).fetchone():
        raise DuplicateMileageWeek(
            "That person already has mileage for that week. Edit the weekly total in View History."
        )


def expense_labels_match(category, tag, note, candidate_tag, candidate_note):
    def normalized(value):
        result = " ".join((value or "").split()).casefold()
        if category == "vehicle" and result in ("gas", "gasoline", "fuel"):
            return "fuel"
        return result

    tag, note = normalized(tag), normalized(note)
    other_tag, other_note = normalized(candidate_tag), normalized(candidate_note)
    if tag and other_tag:
        return tag == other_tag
    # Older untagged rows can match the same description, or an exact tag
    # label recorded as their description. No substring/fuzzy matches.
    return bool({tag, note}.intersection({other_tag, other_note}) - {""})


def lock_expense_writes(conn, household):
    # Separate lock/read statements let READ COMMITTED see a competing write
    # that finished while we waited. The lock lasts through the insert/commit.
    conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
                 (f"income_optimizer:expense:{household}",))


def check_duplicate_expense(conn, form, household, fields, tag, original=None):
    if form.get("confirm_duplicate") == "yes":
        return
    paid_on, category, amount, note = fields
    if original and (paid_on, category, amount) == (original["paid_on"], original["kind"], original["amount"]):
        if expense_labels_match(category, tag, note, original["tag"], original["description"]):
            return  # An edit that leaves the duplicate criteria unchanged.
    candidates = conn.execute("""
        SELECT e.tag, e.description
        FROM income_optimizer.expense_entries e
        JOIN income_optimizer.people p ON p.id=e.person_id
        WHERE p.household_id=%s AND NOT p.archived
          AND e.paid_on=%s AND e.kind=%s AND e.amount=%s AND e.id<>%s
    """, (household, paid_on, category, amount, original["id"] if original else 0))
    if any(expense_labels_match(category, tag, note, row["tag"], row["description"]) for row in candidates):
        raise PossibleDuplicateExpense


def add_record(conn, form, household, kind, *, warn_duplicate=False):
    person = person_in_household(conn, form, household)
    if kind == "mileage":
        prepare_weekly_mileage_write(conn, form)
        values = mileage_fields(form)
        check_mileage_week(conn, person, values[0])
        conn.execute("""
            INSERT INTO income_optimizer.mileage_weeks (person_id, week_ending, work_miles, total_miles)
            VALUES (%s, %s, %s, %s)
        """, (person, *values))
        return
    if kind == "expense":
        tag = expense_tag(form)
        fields = entry_fields(form, EXPENSES, tagged=bool(tag))
        lock_expense_writes(conn, household)
        if warn_duplicate:
            check_duplicate_expense(conn, form, household, fields, tag)
        conn.execute("""
            INSERT INTO income_optimizer.expense_entries (person_id, paid_on, kind, amount, description, tag)
            VALUES (%s, %s, %s, %s, %s, %s)
        """, (person, *fields, tag))
        return
    table, dated, note, choices = ENTRY_TABLES[kind]
    query = sql.SQL("""
        INSERT INTO income_optimizer.{table} (person_id, {dated}, kind, amount, {note})
        VALUES (%s, %s, %s, %s, %s)
    """).format(table=sql.Identifier(table), dated=sql.Identifier(dated), note=sql.Identifier(note))
    conn.execute(query, (person, *entry_fields(form, choices)))


def update_record(conn, form, household, kind, *, warn_duplicate=False):
    if kind == "mileage":
        person = person_in_household(conn, form, household)
        original = (person, day(form.get("original_date", "")))
        prepare_weekly_mileage_write(conn, form)
        values = mileage_fields(form)
        check_mileage_week(conn, person, values[0], original[1])
        result = conn.execute("""
            UPDATE income_optimizer.mileage_weeks AS e
            SET week_ending=%s, work_miles=%s, total_miles=%s
            FROM income_optimizer.people AS p
            WHERE p.id=e.person_id AND p.household_id=%s AND NOT p.archived AND e.person_id=%s AND e.week_ending=%s
        """, (*values, household, *original))
    elif kind == "expense":
        tag = expense_tag(form)
        entry = key(form.get("entry", ""))
        lock_expense_writes(conn, household)
        original = conn.execute("""
            SELECT e.id, e.paid_on, e.kind, e.amount, e.description, e.tag
            FROM income_optimizer.expense_entries e
            JOIN income_optimizer.people p ON p.id=e.person_id
            WHERE p.household_id=%s AND NOT p.archived AND e.id=%s
        """, (household, entry)).fetchone()
        if not original:
            raise InputError("That record was not found in this household.")
        if "tag" not in form and form.get("category") == original["kind"]:
            tag = original["tag"]
        fields = entry_fields(form, EXPENSES, tagged=bool(tag))
        if warn_duplicate:
            check_duplicate_expense(conn, form, household, fields, tag, original)
        result = conn.execute("""
            UPDATE income_optimizer.expense_entries AS e
            SET paid_on=%s, kind=%s, amount=%s, description=%s,
                tag=%s
            FROM income_optimizer.people AS p
            WHERE p.id=e.person_id AND p.household_id=%s AND NOT p.archived AND e.id=%s
        """, (*fields, tag, household, entry))
    else:
        table, dated, note, choices = ENTRY_TABLES[kind]
        result = conn.execute(sql.SQL("""
            UPDATE income_optimizer.{table} AS e
            SET {dated}=%s, kind=%s, amount=%s, {note}=%s
            FROM income_optimizer.people AS p
            WHERE p.id=e.person_id AND p.household_id=%s AND NOT p.archived AND e.id=%s
        """).format(table=sql.Identifier(table), dated=sql.Identifier(dated), note=sql.Identifier(note)),
            (*entry_fields(form, choices), household, key(form.get("entry", ""))))
    if result.rowcount != 1:
        raise InputError("That record was not found in this household.")


def remove_record(conn, form, household, kind):
    if form.get("confirm") != "yes":
        raise InputError("Confirm the removal before deleting a record.")
    if kind == "mileage":
        identity = (key(form.get("person", "")), day(form.get("date", "")))
        prepare_weekly_mileage_write(conn, form)
        result = conn.execute("""
            DELETE FROM income_optimizer.mileage_weeks AS e USING income_optimizer.people AS p
            WHERE p.id=e.person_id AND p.household_id=%s AND NOT p.archived AND e.person_id=%s AND e.week_ending=%s
        """, (household, *identity))
    else:
        table = ENTRY_TABLES[kind][0]
        result = conn.execute(sql.SQL("""
            DELETE FROM income_optimizer.{table} AS e USING income_optimizer.people AS p
            WHERE p.id=e.person_id AND p.household_id=%s AND NOT p.archived AND e.id=%s
        """).format(table=sql.Identifier(table)), (household, key(form.get("entry", ""))))
    if result.rowcount != 1:
        raise InputError("That record was not found in this household.")


def create_app():
    app = Flask(__name__)
    app.config.update(
        SECRET_KEY=secrets.token_hex(32), TRUSTED_HOSTS=["127.0.0.1", "localhost"],
        MAX_CONTENT_LENGTH=8 * 1024, SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Strict", SESSION_COOKIE_NAME="income_optimizer_session",
    )
    app.add_template_filter(money)

    @app.before_request
    def check_form():
        if request.method == "POST":
            expected = session.get("csrf", "")
            supplied = request.form.get("csrf", "")
            if not expected or not supplied.isascii() or not hmac.compare_digest(expected, supplied):
                abort(400, "This form expired. Reload the dashboard and try again.")
        elif "csrf" not in session:
            session["csrf"] = secrets.token_urlsafe(32)

    @app.after_request
    def headers(response):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Content-Security-Policy"] = (
            "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
        )
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.get("/")
    def dashboard():
        try:
            start, end, method, rate = report_period(request.args)
            selected = key(request.args["household"]) if request.args.get("household") else None
            with connection() as conn:
                conn.read_only = True
                data = dashboard_data(conn, selected, start, end, method, rate)
            return render_template(
                "dashboard.html", **data, start=start, end=end, method=method, rate=rate, today=date.today(),
                income_kinds=INCOME, expense_kinds=EXPENSES, focus=request.args.get("focus"),
            )
        except InputError as exc:
            return render_template("error.html", message=str(exc)), 400

    @app.post("/household")
    def create_household():
        try:
            name = label(request.form.get("name", ""), "a household name")
            with connection() as conn:
                selected = conn.execute(
                    "INSERT INTO income_optimizer.households(name) VALUES (%s) RETURNING id", (name,),
                ).fetchone()["id"]
        except InputError as exc:
            flash(str(exc), "error")
            return redirect(url_for("dashboard"), code=303)
        flash("Household created. Add a person to get started.", "success")
        return redirect(url_for("dashboard", household=selected, focus="people", _anchor="people"), code=303)

    @app.post("/household/<int:household>/<action>")
    def change(household, action):
        if not 0 < household < 2**63:
            abort(404)
        kind = request.form.get("kind", "")
        if action != "person" and (action not in ("add", "remove") or kind not in (*ENTRY_TABLES, "mileage")):
            abort(404)
        target = {"person": "people", "add": "entry-" + kind, "remove": "recent-" + kind}[action]
        retained = {k: request.form[k] for k in ("start", "end", "rate", "vehicle_method") if k in request.form}
        try:
            report_period(retained)
        except InputError:
            retained = {}
        try:
            with connection() as conn:
                if action == "person":
                    inserted = conn.execute("""
                        INSERT INTO income_optimizer.people(household_id, name)
                        SELECT id, %s FROM income_optimizer.households WHERE id = %s
                    """, (label(request.form.get("name", ""), "a name"), household))
                    if not inserted.rowcount:
                        raise InputError("That household was not found.")
                elif action == "add":
                    add_record(conn, request.form, household, kind)
                else:
                    remove_record(conn, request.form, household, kind)
            flash({"person": "Person added.", "add": "Record saved.", "remove": "Record removed."}[action], "success")
        except (DuplicateMileageWeek, psycopg.errors.UniqueViolation):
            flash("A mileage record already exists for that person and week. Correct the weekly total instead.", "error")
        except InputError as exc:
            flash(str(exc), "error")
        return redirect(url_for("dashboard", household=household, focus=target, _anchor=target, **retained), code=303)

    @app.errorhandler(psycopg.Error)
    def database_error(_error):
        return render_template("error.html", message=(
            "The database operation could not finish. Check your PostgreSQL connection, schema, and app permissions."
        )), 503

    return app


if __name__ == "__main__":
    if not os.environ.get("PGDATABASE"):
        raise SystemExit("Set PGDATABASE before starting the app. See the README.")
    print("Income Optimizer: http://127.0.0.1:5050", flush=True)
    serve(create_app(), host="127.0.0.1", port=5050, clear_untrusted_proxy_headers=True)
