"""A private, local browser interface for the PostgreSQL ledger."""

from datetime import date
import hmac
import os
import secrets

from flask import Flask, abort, flash, redirect, render_template, request, session, url_for
import psycopg
from waitress import serve

from ledger_records import (
    INCOME, EXPENSES, ENTRY_TABLES, DuplicateMileageWeek, InputError,
    add_record, connection, dashboard_data, key, label, remove_record, report_period,
)

def money(value):
    return "Unavailable" if value is None else f"${value:,.2f}"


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
