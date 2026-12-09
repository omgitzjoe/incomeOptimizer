"""A private, local browser interface for the PostgreSQL ledger."""

from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import hmac
import os
import re
import secrets

from flask import Flask, abort, flash, redirect, render_template, request, session, url_for
import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from waitress import serve

from ledger_report import report_rows

INCOME = {"paycheck": "Paycheck", "gig": "Gig income", "other": "Other income"}
EXPENSES = {"vehicle": "Vehicle", "work": "Other work"}
ENTRY_TABLES = {
    "income": ("income_entries", "received_on", "source", INCOME),
    "expense": ("expense_entries", "paid_on", "description", EXPENSES),
}


class InputError(ValueError):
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
    if not re.fullmatch(rf"-?[0-9]{{1,12}}(\.[0-9]{{1,{scale}}})?", value):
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
    end = day(args.get("end", date(today.year, 12, 31).isoformat()))
    if start > end:
        raise InputError("End date must be on or after the start date.")
    raw_rate = args.get("rate", "")
    rate = decimal_value(raw_rate, "mileage rate", 1000, scale=4) if raw_rate else None
    return start, end, rate


def recent_entries(conn, household, kind):
    table, dated, note, _ = ENTRY_TABLES[kind]
    return conn.execute(
        sql.SQL("""
            SELECT e.id, e.{dated} AS entry_date, e.{note} AS note, e.kind, e.amount,
                   p.name AS person{breakdown}
            FROM income_optimizer.{table} AS e
            JOIN income_optimizer.people AS p ON p.id = e.person_id
            WHERE p.household_id = %s
            ORDER BY e.{dated} DESC, e.id DESC LIMIT 25
        """).format(table=sql.Identifier(table), dated=sql.Identifier(dated), note=sql.Identifier(note),
                    breakdown=sql.SQL(", e.gig_gross, e.platform_fee" if kind == "income" else "")),
        (household,),
    ).fetchall()


def dashboard_data(conn, chosen, start, end, rate):
    households = conn.execute("SELECT id, name FROM income_optimizer.households ORDER BY id").fetchall()
    if not households:
        return {"households": []}
    selected = next((h for h in households if h["id"] == chosen), None) if chosen else households[0]
    if selected is None:
        raise InputError("That household was not found.")
    household = selected["id"]
    rows = report_rows(conn, household, start, end)
    for row in rows:
        row["mileage_estimate"] = (
            (row["work_miles"] * rate).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)
            if rate is not None and row["total_miles"] else None
        )
    mileage = conn.execute("""
        SELECT p.id AS person_id, p.name AS person, m.week_ending, m.work_miles, m.total_miles
        FROM income_optimizer.mileage_weeks AS m
        JOIN income_optimizer.people AS p ON p.id = m.person_id
        WHERE p.household_id = %s ORDER BY m.week_ending DESC, p.id LIMIT 25
    """, (household,)).fetchall()
    net = [r["net_gig_estimate"] for r in rows]
    return dict(
        households=households, selected=selected, rows=rows, mileage=mileage,
        income=recent_entries(conn, household, "income"),
        expenses=recent_entries(conn, household, "expense"),
        gross=sum(r["paycheck_income"] + r["gig_income"] + r["other_income"] for r in rows),
        spending=sum(r["vehicle_spending"] + r["other_work_spending"] for r in rows),
        net=None if None in net else sum(net),
    )


def person_in_household(conn, form, household):
    person = key(form.get("person", ""))
    row = conn.execute(
        "SELECT 1 FROM income_optimizer.people WHERE id = %s AND household_id = %s",
        (person, household),
    ).fetchone()
    if not row:
        raise InputError("Choose a person in this household.")
    return person


def add_record(conn, form, household, kind):
    person = person_in_household(conn, form, household)
    if kind == "mileage":
        work = decimal_value(form.get("work_miles", ""), "work miles", 10**10)
        total = decimal_value(form.get("total_miles", ""), "total miles", 10**10)
        if work > total:
            raise InputError("Work miles cannot be greater than total miles.")
        conn.execute("""
            INSERT INTO income_optimizer.mileage_weeks (person_id, week_ending, work_miles, total_miles)
            VALUES (%s, %s, %s, %s)
        """, (person, day(form.get("date", "")), work, total))
        return
    table, dated, note, choices = ENTRY_TABLES[kind]
    category = form.get("category")
    if category not in choices:
        raise InputError("Choose a valid category.")
    earned, fee = form.get("gig_gross", "").strip(), form.get("platform_fee", "").strip()
    if earned or fee:
        if kind != "income" or category != "gig":
            raise InputError("Earnings and a platform fee are only for gig payments.")
        if form.get("amount", "").strip():
            raise InputError("Enter gross earnings and the fee, or a single unclassified amount, not both.")
        gross = decimal_value(earned, "gross earnings", 10**12)
        platform_fee = decimal_value(fee, "platform fee", 10**12)
        if gross <= 0 or platform_fee > gross:
            raise InputError("Gross earnings must be positive and the fee cannot exceed earnings.")
        conn.execute("""
            INSERT INTO income_optimizer.income_entries
                (person_id, received_on, kind, amount, source, gig_gross, platform_fee)
            VALUES (%s, %s, 'gig', %s, %s, %s, %s)
        """, (person, day(form.get("date", "")), gross - platform_fee,
              label(form.get("note", ""), "a source"), gross, platform_fee))
        return
    amount = decimal_value(form.get("amount", ""), "amount", 10**12, allow_negative=True)
    if not amount:
        raise InputError("Enter a nonzero amount.")
    query = sql.SQL("""
        INSERT INTO income_optimizer.{table} (person_id, {dated}, kind, amount, {note})
        VALUES (%s, %s, %s, %s, %s)
    """).format(table=sql.Identifier(table), dated=sql.Identifier(dated), note=sql.Identifier(note))
    conn.execute(query, (person, day(form.get("date", "")), category, amount,
                         label(form.get("note", ""), "a source or description")))


def remove_record(conn, form, household, kind):
    if form.get("confirm") != "yes":
        raise InputError("Confirm the removal before deleting a record.")
    if kind == "mileage":
        result = conn.execute("""
            DELETE FROM income_optimizer.mileage_weeks AS e USING income_optimizer.people AS p
            WHERE p.id=e.person_id AND p.household_id=%s AND e.person_id=%s AND e.week_ending=%s
        """, (household, key(form.get("person", "")), day(form.get("date", ""))))
    else:
        table = ENTRY_TABLES[kind][0]
        result = conn.execute(sql.SQL("""
            DELETE FROM income_optimizer.{table} AS e USING income_optimizer.people AS p
            WHERE p.id=e.person_id AND p.household_id=%s AND e.id=%s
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
            start, end, rate = report_period(request.args)
            selected = key(request.args["household"]) if request.args.get("household") else None
            with connection() as conn:
                conn.read_only = True
                data = dashboard_data(conn, selected, start, end, rate)
            return render_template(
                "dashboard.html", **data, start=start, end=end, rate=rate, today=date.today(),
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
        retained = {k: request.form[k] for k in ("start", "end", "rate") if k in request.form}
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
        except InputError as exc:
            flash(str(exc), "error")
        except psycopg.errors.UniqueViolation:
            flash("A mileage record already exists for that person and week-ending date.", "error")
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
