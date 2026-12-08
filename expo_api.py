"""Same-machine JSON API and web export; fictional data only until sign-in exists."""

from datetime import date
import os
import re
from pathlib import Path

from flask import Flask, jsonify, request, send_from_directory
from flask.json.provider import DefaultJSONProvider
import psycopg
from waitress import serve
from werkzeug.exceptions import HTTPException

from web_app import (
    ENTRY_TABLES, InputError, add_record, connection, dashboard_data, key, label, remove_record, report_period,
)

DIST = Path(__file__).resolve().parent / "frontend" / "dist"


class ISOJSONProvider(DefaultJSONProvider):
    @staticmethod
    def default(value):
        if isinstance(value, date):
            return value.isoformat()
        return DefaultJSONProvider.default(value)


def create_api():
    database = os.getenv("PGDATABASE", "")
    if os.getenv("INCOME_EXPO_DEMO") != "1" or not re.fullmatch(r"[A-Za-z0-9_]+_(demo|expo_test)", database):
        raise RuntimeError("Set INCOME_EXPO_DEMO=1 and use a disposable database ending in _demo or _expo_test.")
    loopback = ("", "127.0.0.1", "::1", "localhost")
    host = os.getenv("PGHOST", "")
    if ((host not in loopback and not host.startswith("/")) or "," in host
            or os.getenv("PGHOSTADDR", "") not in loopback or os.getenv("PGSERVICE")):
        raise RuntimeError("The Expo demo requires a local PostgreSQL connection.")
    app = Flask(__name__)
    app.json = ISOJSONProvider(app)
    app.config.update(TRUSTED_HOSTS=["localhost", "127.0.0.1", "10.0.2.2"], MAX_CONTENT_LENGTH=8192)

    @app.before_request
    def local_writes():
        if request.method not in ("POST", "DELETE"):
            return
        origin = request.headers.get("Origin")
        if (origin and origin != request.host_url.rstrip("/")) or request.headers.get("Sec-Fetch-Site") == "cross-site":
            return jsonify(error="Cross-origin writes are disabled."), 403
        if request.method == "POST" and not request.is_json:
            return jsonify(error="Use JSON for record changes."), 415

    @app.after_request
    def response_headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        if request.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    def body():
        value = request.get_json(silent=True)
        if not isinstance(value, dict) or any(not isinstance(item, str) for item in value.values()):
            raise InputError("Provide a JSON object with text fields.")
        return value

    @app.errorhandler(InputError)
    def bad_input(error):
        return jsonify(error=str(error)), 400

    @app.errorhandler(psycopg.errors.UniqueViolation)
    def duplicate(_error):
        return jsonify(error="That person already has mileage for this week-ending date."), 409

    @app.errorhandler(psycopg.Error)
    def unavailable(_error):
        return jsonify(error="The demo database could not finish the operation. Check its connection and setup."), 503

    @app.errorhandler(HTTPException)
    def http_error(error):
        if request.path.startswith("/api/"):
            return jsonify(error=error.description), error.code
        return error

    @app.get("/api/v1/dashboard")
    def dashboard():
        start, end, rate = report_period(request.args)
        chosen = key(request.args["household"]) if request.args.get("household") else None
        with connection() as conn:
            conn.read_only = True
            data = dashboard_data(conn, chosen, start, end, rate)
        return jsonify(data)

    @app.post("/api/v1/households")
    def add_household():
        name = label(body().get("name", ""), "a household name")
        with connection() as conn:
            row = conn.execute(
                "INSERT INTO income_optimizer.households(name) VALUES (%s) RETURNING id", (name,),
            ).fetchone()
        return jsonify(row), 201

    @app.post("/api/v1/households/<household>/people")
    def add_person(household):
        name = label(body().get("name", ""), "a name")
        with connection() as conn:
            row = conn.execute("""
                INSERT INTO income_optimizer.people(household_id, name)
                SELECT id, %s FROM income_optimizer.households WHERE id = %s RETURNING id
            """, (name, key(household))).fetchone()
        if row is None:
            raise InputError("That household was not found.")
        return jsonify(row), 201

    @app.post("/api/v1/households/<household>/records/<kind>")
    def add(household, kind):
        if kind not in (*ENTRY_TABLES, "mileage"):
            return jsonify(error="Unknown record type."), 404
        with connection() as conn:
            add_record(conn, body(), key(household), kind)
        return jsonify(saved=True), 201

    @app.post("/api/v1/households/<household>/records/<kind>/remove")
    def remove(household, kind):
        if kind not in (*ENTRY_TABLES, "mileage"):
            return jsonify(error="Unknown record type."), 404
        with connection() as conn:
            remove_record(conn, body(), key(household), kind)
        return jsonify(removed=True)

    @app.get("/")
    def index():
        if not (DIST / "index.html").is_file():
            return "The Expo website has not been built. Run npm run build:web in frontend.", 503
        return send_from_directory(DIST, "index.html")

    @app.get("/<path:asset>")
    def static_asset(asset):
        return send_from_directory(DIST, asset)

    return app


if __name__ == "__main__":
    try:
        api = create_api()
    except RuntimeError as exc:
        raise SystemExit(str(exc)) from exc
    print("Income Optimizer Expo demo: http://127.0.0.1:5051", flush=True)
    serve(api, host="127.0.0.1", port=5051, clear_untrusted_proxy_headers=True)
