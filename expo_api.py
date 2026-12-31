"""Expo ledger API for a local demo or authenticated cloud database."""

from contextlib import contextmanager
from datetime import date, datetime, timezone
import hashlib
import json
import os
import re
from pathlib import Path
from uuid import UUID

from flask import Flask, g, jsonify, request, send_from_directory, render_template_string
from flask.json.provider import DefaultJSONProvider
import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from waitress import serve
from werkzeug.exceptions import HTTPException

from cloud_auth import AuthUnavailable, verify_user
from entry_reminders import change_reminder, configured as reminders_configured, create_reminder, list_reminders
from ledger_records import (
    ENTRY_TABLES, DuplicateMileageWeek, InputError, PossibleDuplicateExpense, add_record, connection, dashboard_data, day, key, label, remove_record, report_period, update_record,
)

from monthly_details import get_month
from monthly_statement import get_month_statement
from weekly_sheet import get_weekly_sheet, recent_source_weeks
from benefits_snapshot import period_comparison, snapshot
from medicaid_limits import STATE_CODES, compare_monthly_income, supported_states
from medicaid_reference import state_reference
from security_headers import apply_security_headers
from release_config import InviteRelease, PublicRelease, load_invite_release
from runtime_role import prepare_runtime_role

PREVIEW_NOTICE = "owner-preview-2026-12-v1"

DIST = Path(__file__).resolve().parent / "frontend" / "dist"
PUBLIC_STATIC = Path(__file__).resolve().parent / "static"
DELETION_PATH = "/api/v1/account/deletion"
DELETION_CONFIRMATION = "DELETE MY ACCOUNT"


class AccountDeletionPending(Exception):
    """An account cannot access personal data after requesting deletion."""


class ISOJSONProvider(DefaultJSONProvider):
    @staticmethod
    def default(value):
        if isinstance(value, date):
            return value.isoformat()
        return DefaultJSONProvider.default(value)


def create_api(*, owner_preview=False, release: InviteRelease | PublicRelease | None = None):
    cloud = os.getenv("INCOME_EXPO_CLOUD") == "1"
    deletion_enabled = cloud and os.getenv("INCOME_ACCOUNT_DELETION") == "1"
    trusted_hosts = ["localhost", "127.0.0.1", "10.0.2.2"]
    owner_id = None
    if release and (owner_preview or not cloud or not deletion_enabled):
        raise RuntimeError("A release requires cloud mode with deletion enabled, separate from the owner preview.")
    consent_enabled = bool(release) or (owner_preview and os.getenv("INCOME_PREVIEW_CONSENT") == "1")
    notice_version = release.policy_version if release else PREVIEW_NOTICE
    if owner_preview:
        if not cloud:
            raise RuntimeError("An owner preview requires cloud mode.")
        try:
            owner_id = UUID(os.environ["INCOME_PREVIEW_OWNER_ID"])
        except (KeyError, ValueError) as exc:
            raise RuntimeError("Set INCOME_PREVIEW_OWNER_ID to the allowed Supabase user ID.") from exc
    if cloud:
        if os.getenv("INCOME_EXPO_DEMO") == "1":
            raise RuntimeError("Select one API mode.")
        url = os.environ["SUPABASE_URL"].rstrip("/")
        publishable_key = os.environ["SUPABASE_PUBLISHABLE_KEY"]
        hostname = os.environ["INCOME_APP_HOST"]
        if (not re.fullmatch(r"https://[a-z0-9-]+\.supabase\.co", url)
                or not publishable_key.startswith("sb_publishable_")
                or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.-]+", hostname)):
            raise RuntimeError("Check the Supabase URL, publishable key and public host.")
        if release and hostname != release.host:
            raise RuntimeError("The configured release host does not match the API host.")
        trusted_hosts = [hostname]
        dsn = os.environ["INCOME_DATABASE_URL"]
        tls_root = os.environ["INCOME_DATABASE_CA"]
    else:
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
    app.config.update(TRUSTED_HOSTS=trusted_hosts, MAX_CONTENT_LENGTH=8192)

    @contextmanager
    def ledger(*, allow_deletion=False):
        if not cloud:
            with connection() as conn:
                yield conn
            return
        with psycopg.connect(
            dsn, sslmode="verify-full", sslrootcert=tls_root, gssencmode="disable",
            connect_timeout=4, row_factory=dict_row,
        ) as conn:
            if not prepare_runtime_role(conn, public=isinstance(release, PublicRelease)):
                raise AuthUnavailable
            conn.execute("SELECT set_config('income.user_id', %s, true)", (str(g.user_id),))
            if deletion_enabled and not allow_deletion:
                if deletion_status(conn) != "none":
                    raise AccountDeletionPending
            # Every household-scoped route independently requires ownership.
            # A membership row is not an authorization grant. RLS enforces
            # the same rule even for direct restricted-role database writes.
            household = (request.view_args or {}).get("household")
            if household is not None and not conn.execute(
                "SELECT 1 FROM income_optimizer.households WHERE id=%s AND owner_id=%s",
                (key(household), g.user_id),
            ).fetchone():
                raise InputError("That household was not found.")
            yield conn

    def deletion_status(conn):
        row = conn.execute(
            "SELECT income_optimizer.current_account_deletion_status() AS status"
        ).fetchone()
        return row["status"]

    @app.before_request
    def authenticate():
        # Flask can run before_request handlers even after its routing layer
        # flags an untrusted Host. Reject before Auth or database work.
        if cloud and request.host != hostname:
            return jsonify(error="Unrecognized application host."), 400
        if cloud and request.path.startswith("/api/"):
            auth_header = request.headers.get("Authorization", "")
            if isinstance(release, PublicRelease):
                g.user_id = verify_user(url, publishable_key, auth_header, require_verified_email=True)
            else:
                g.user_id = verify_user(url, publishable_key, auth_header)
            if g.user_id is None:
                return jsonify(error="Sign in to continue."), 401
            if owner_id is not None and g.user_id != owner_id:
                return jsonify(error="This preview is only available to its owner."), 403
            if isinstance(release, InviteRelease) and g.user_id not in release.allowed_users:
                return jsonify(error="This release is limited to invited accounts."), 403

    @app.before_request
    def account_deletion_gate():
        # Every route that reads/writes ledger data already checks deletion
        # status in its own transaction (including the RLS lock). Notice-gated
        # routes also check when consent is enabled. Only pure/disabled routes
        # without that connection need this additional check; keep this set
        # in sync when adding API routes that return without using ledger().
        if deletion_enabled and not consent_enabled and request.endpoint in {
            "preview_notice", "benefits_household", "benefits_summary", "benefits_review",
            "medicaid_reference", "medicaid_comparison", "add_household",
        }:
            with ledger():
                pass

    @app.errorhandler(AccountDeletionPending)
    def deletion_pending(_error):
        return jsonify(code="ACCOUNT_DELETION_PENDING",
                       error="Account deletion has been requested. Access is locked while it is processed."), 423

    @app.errorhandler(AuthUnavailable)
    def auth_unavailable(_error):
        return jsonify(error="Account service is temporarily unavailable."), 503

    @app.before_request
    def local_writes():
        if request.method not in ("POST", "DELETE"):
            return
        origin = request.headers.get("Origin")
        if (origin and origin != (f"https://{hostname}" if cloud else request.host_url.rstrip("/"))) or request.headers.get("Sec-Fetch-Site") == "cross-site":
            return jsonify(error="Cross-origin writes are disabled."), 403
        if request.method == "POST" and not request.is_json:
            return jsonify(error="Use JSON for record changes."), 415

    @app.after_request
    def response_headers(response):
        return apply_security_headers(response, request, cloud=cloud, auth_url=url if cloud else None,
                                      turnstile=cloud and bool(os.getenv("EXPO_PUBLIC_TURNSTILE_SITE_KEY")))

    def body():
        value = request.get_json(silent=True)
        if not isinstance(value, dict) or any(not isinstance(item, str) for item in value.values()):
            raise InputError("Provide a JSON object with text fields.")
        return value

    @app.errorhandler(InputError)
    def bad_input(error):
        return jsonify(error=str(error)), 400

    @app.errorhandler(DuplicateMileageWeek)
    def mileage_duplicate(error):
        return jsonify(error=str(error)), 409

    @app.errorhandler(PossibleDuplicateExpense)
    def expense_duplicate(_error):
        return jsonify(code="POSSIBLE_DUPLICATE_EXPENSE",
                       error="A similar expense is already logged for that date and amount."), 409

    @app.errorhandler(psycopg.errors.UniqueViolation)
    def duplicate(_error):
        return jsonify(error="That person already has mileage for that week. Edit the weekly total in View History."), 409

    @app.errorhandler(psycopg.Error)
    def unavailable(_error):
        return jsonify(error="The database could not finish the operation."), 503

    @app.errorhandler(HTTPException)
    def http_error(error):
        if request.path.startswith("/api/"):
            return jsonify(error=error.description), error.code
        return error

    @app.route(DELETION_PATH, methods=["GET", "POST"])
    def account_deletion():
        if not deletion_enabled:
            if request.method == "POST":
                return jsonify(error="Account deletion requests are not enabled on this deployment."), 404
            return jsonify(enabled=False, status="none", requested_at=None)
        if request.method == "POST" and body() != {"confirmation": DELETION_CONFIRMATION}:
            raise InputError("Type DELETE MY ACCOUNT exactly to request account deletion.")
        with ledger(allow_deletion=True) as conn:
            status = deletion_status(conn)  # Locks the account until commit.
            if status not in ("none", "pending", "completed"):
                raise AuthUnavailable
            created = False
            if request.method == "POST" and status == "none":
                row = conn.execute("""
                    INSERT INTO income_optimizer.account_deletion_requests(user_id)
                    VALUES (%s) ON CONFLICT DO NOTHING RETURNING requested_at
                """, (g.user_id,)).fetchone()
                created = row is not None
                status = "pending"
            requested_at = None
            if status == "pending":
                row = conn.execute("""
                    SELECT requested_at FROM income_optimizer.account_deletion_requests
                    WHERE user_id = %s
                """, (g.user_id,)).fetchone()
                if row is None:
                    raise AuthUnavailable
                requested_at = row["requested_at"].astimezone(timezone.utc).isoformat()
        return jsonify(enabled=True, status=status, requested_at=requested_at), 202 if created else 200

    @app.post("/api/v1/account")
    def initialize_account():
        if not cloud:
            return jsonify(error="Accounts are available in cloud mode."), 404
        body()
        with ledger() as conn:
            row = conn.execute("""
                INSERT INTO income_optimizer.households(name) VALUES ('My household')
                ON CONFLICT (owner_id) DO NOTHING RETURNING id
            """).fetchone()
            if row:
                conn.execute("INSERT INTO income_optimizer.people(household_id, name) VALUES (%s, 'Me')", (row["id"],))
        return jsonify(ready=True)

    def notice_accepted(conn):
        return conn.execute("""
            SELECT 1 FROM income_optimizer.preview_acknowledgments
            WHERE user_id = %s AND version = %s
        """, (g.user_id, notice_version)).fetchone() is not None

    @app.before_request
    def require_preview_notice():
        if (consent_enabled and request.path.startswith("/api/")
                and request.path not in ("/api/v1/preview-notice", DELETION_PATH)
                and (release or request.path != "/api/v1/account")):
            with ledger() as conn:
                if not notice_accepted(conn):
                    return jsonify(error="Accept the current terms and privacy notice to continue." if release else "Accept the preview notice to continue."), 428

    @app.route("/api/v1/preview-notice", methods=["GET", "POST"])
    def preview_notice():
        if not consent_enabled:
            return jsonify(enabled=False, accepted=False, version=None)
        with ledger() as conn:
            if request.method == "POST":
                if body().get("version") != notice_version:
                    return jsonify(error="Reload to review the current notice."), 409
                conn.execute("""
                    INSERT INTO income_optimizer.preview_acknowledgments (user_id, version)
                    VALUES (%s, %s) ON CONFLICT DO NOTHING
                """, (g.user_id, notice_version))
            return jsonify(enabled=True, accepted=notice_accepted(conn), version=notice_version)

    @app.route("/api/v1/benefits/household", methods=["GET", "POST"])
    def benefits_household():
        verified_states = supported_states()
        if not consent_enabled:
            return jsonify(enabled=False, household_size=None, state=None, verified_states=verified_states)
        with ledger() as conn:
            if request.method == "POST":
                values = body()
                raw = values.get("household_size", "").strip()
                state = values.get("state")
                if not re.fullmatch(r"[0-9]{1,3}", raw) or not int(raw):
                    raise InputError("Enter a household size between 1 and 999.")
                if state is not None and state not in STATE_CODES:
                    raise InputError("Choose your state from the list.")
                conn.execute("""
                    INSERT INTO income_optimizer.benefits_household_setup AS profile (user_id, household_size, state)
                    VALUES (%s, %s, %s)
                    ON CONFLICT (user_id) DO UPDATE
                    SET household_size = EXCLUDED.household_size, state = coalesce(EXCLUDED.state, profile.state)
                """, (g.user_id, int(raw), state))
            row = conn.execute("""
                SELECT household_size, state FROM income_optimizer.benefits_household_setup WHERE user_id = %s
            """, (g.user_id,)).fetchone()
            return jsonify(enabled=True, household_size=row["household_size"] if row else None,
                           state=row["state"] if row else None, verified_states=verified_states)

    @app.get("/api/v1/households/<household>/benefits/summary")
    def benefits_summary(household):
        if not consent_enabled:
            return jsonify(periods=[], configured=False)
        utc_today = date.today()
        as_of = day(request.args.get("as_of", utc_today.isoformat()))
        if abs((as_of - utc_today).days) > 1:
            raise InputError("Check the date on your device.")
        with ledger() as conn:
            household_id = key(household)
            if not conn.execute(
                "SELECT 1 FROM income_optimizer.households WHERE id = %s", (household_id,),
            ).fetchone():
                raise InputError("That household was not found.")
            profile = conn.execute("""
                SELECT state, household_size, to_jsonb(profile)->'review_dismissals' AS review_dismissals
                FROM income_optimizer.benefits_household_setup AS profile WHERE user_id = %s
            """, (g.user_id,)).fetchone()
            if not profile or not profile["state"]:
                return jsonify(periods=[], configured=False)
            return jsonify(configured=True, periods=snapshot(
                conn, household_id, profile["state"], profile["household_size"], today=as_of, dismissals=profile["review_dismissals"],
            ))

    @app.post("/api/v1/households/<household>/benefits/review")
    def benefits_review(household):
        if not consent_enabled:
            return jsonify(error="Review preferences are unavailable."), 409
        values = body()
        as_of = day(values.get("as_of", ""))
        if abs((as_of - date.today()).days) > 1:
            raise InputError("Check the date on your device.")
        month, kind, token, action = (values.get(k, "") for k in ("month", "kind", "token", "action"))
        if (action not in ("dismiss", "restore") or kind not in ("business_loss", "mileage", "income", "negative_income")
                or not re.fullmatch(r"[0-9]{4}-[0-9]{2}", month)
                or not re.fullmatch(r"[0-9a-f]{64}", token)):
            raise InputError("Choose a valid review item.")
        with ledger() as conn:
            household_id = key(household)
            if not conn.execute("SELECT 1 FROM income_optimizer.households WHERE id=%s AND owner_id=%s",
                                (household_id, g.user_id)).fetchone():
                raise InputError("That household was not found.")
            profile = conn.execute("""
                SELECT state, household_size, to_jsonb(profile)->'review_dismissals' AS review_dismissals
                FROM income_optimizer.benefits_household_setup AS profile WHERE user_id=%s FOR UPDATE
            """, (g.user_id,)).fetchone()
            if not profile or not profile["state"] or profile["review_dismissals"] is None:
                return jsonify(error="Review preferences are unavailable. Refresh and try again."), 409
            dismissals = profile["review_dismissals"]
            periods = snapshot(conn, household_id, profile["state"], profile["household_size"],
                               today=as_of, dismissals=dismissals)
            period = next((p for p in periods if p["month"] == month), None)
            target = next((a for a in period["review_alerts"] if a["kind"] == kind and a["token"] == token), None) if period else None
            if not target:
                return jsonify(error="This review item has changed. Refresh before dismissing it."), 409
            pref_key = month + ":" + kind
            if action == "dismiss":
                dismissals[pref_key] = token
            else:
                dismissals.pop(pref_key, None)
            # A bounded acknowledgment history protects the free database.
            # New writes are limited to the two current review periods.
            dismissals = dict(sorted(dismissals.items())[-480:])
            conn.execute("UPDATE income_optimizer.benefits_household_setup SET review_dismissals=%s WHERE user_id=%s",
                         (Jsonb(dismissals), g.user_id))
            target["dismissed"] = action == "dismiss"
            return jsonify(configured=True, periods=periods)

    @app.get("/api/v1/benefits/medicaid/reference/<state>")
    def medicaid_reference(state):
        reference = state_reference(state)
        if reference is None:
            raise InputError("Choose your state from the list.")
        return jsonify(reference)

    @app.post("/api/v1/benefits/medicaid")
    def medicaid_comparison():
        data = body()
        return jsonify(compare_monthly_income(
            data.get("state", ""), data.get("program", ""), data.get("month", ""),
            data.get("household_size", ""), data.get("monthly_income", ""),
        ))

    @app.get("/api/v1/households/<household>/weekly-sheet")
    def weekly_sheet(household):
        year = request.args.get("year", "")
        offset = request.args.get("offset", "0")
        person = request.args.get("person")
        week = request.args.get("week")
        if (not re.fullmatch(r"[0-9]{4}", year) or not 2 <= int(year) <= 9998
                or not re.fullmatch(r"[0-9]{1,6}", offset)):
            raise InputError("Choose a valid spreadsheet year and page.")
        with ledger() as conn:
            if not cloud:
                conn.read_only = True
            return jsonify(get_weekly_sheet(
                conn, key(household), key(person) if person else None, int(year),
                day(week) if week else None, int(offset), owner=g.user_id if cloud else None,
            ))

    @app.get("/api/v1/households/<household>/recent-source-weeks")
    def recent_weeks(household):
        kind = request.args.get("kind", "")
        as_of = day(request.args.get("as_of", date.today().isoformat()))
        week = request.args.get("week")
        offset = request.args.get("offset", "0")
        if not re.fullmatch(r"[0-9]{1,6}", offset):
            raise InputError("Choose a valid page.")
        with ledger() as conn:
            if not cloud:
                conn.read_only = True
            return jsonify(recent_source_weeks(
                conn, key(household), kind, as_of, day(week) if week else None,
                request.args.get("category"), request.args.get("source"), int(offset),
                owner=g.user_id if cloud else None,
            ))

    @app.get("/api/v1/households/<household>/history/<month>")
    def monthly_history(household, month):
        end = day(request.args.get("end", date.today().isoformat()))
        if end.year < 2 or end.year > 9998:
            raise InputError("Choose a valid reporting date.")
        kind = request.args.get("kind", "income")
        offset = request.args.get("offset", "0")
        if kind not in (*ENTRY_TABLES, "mileage") or not re.fullmatch(r"[0-9]{1,6}", offset):
            raise InputError("Choose a record type and a valid page.")
        with ledger() as conn:
            if not cloud:
                conn.read_only = True
            person = request.args.get("person")
            business_only = request.args.get("business_only", "0")
            if business_only not in ("0", "1") or (business_only == "1" and kind != "income"):
                raise InputError("Choose a valid record filter.")
            return jsonify(get_month(conn, key(household), month, end, kind, int(offset),
                                     person=key(person) if person is not None else None,
                                     business_only=business_only == "1"))

    @app.get("/api/v1/households/<household>/history/<month>/summary")
    def monthly_statement(household, month):
        end = day(request.args.get("end", date.today().isoformat()))
        if not 2 <= end.year <= 9998:
            raise InputError("Choose a valid reporting date.")
        with ledger() as conn:
            if not cloud:
                conn.read_only = True
            return jsonify(get_month_statement(conn, key(household), month, end, owner=g.user_id if cloud else None))

    @app.get("/api/v1/dashboard")
    def dashboard():
        start, end, method, rate = report_period(request.args)
        chosen = key(request.args["household"]) if request.args.get("household") else None
        with ledger() as conn:
            if not cloud:
                conn.read_only = True
            benefits = None
            if consent_enabled and cloud:
                profile = conn.execute("""
                    SELECT state, household_size, to_jsonb(profile)->'review_dismissals' AS review_dismissals
                    FROM income_optimizer.benefits_household_setup AS profile WHERE user_id = %s
                """, (g.user_id,)).fetchone()
                if profile and profile["state"]:
                    def benefits(first, last, ongoing, rows, has_income):
                        return period_comparison(profile["state"], profile["household_size"],
                                                 first, last, ongoing, rows, has_income, profile["review_dismissals"])
            data = dashboard_data(conn, chosen, start, end, method, rate,
                                  owner=g.user_id if cloud else None, benefits=benefits)
            if data.get("selected") and (not cloud or conn.execute("""
                SELECT 1 FROM income_optimizer.households WHERE id=%s AND owner_id=%s
            """, (data["selected"]["id"], g.user_id)).fetchone()):
                if cloud:
                    primary = conn.execute("""
                        SELECT id FROM income_optimizer.people
                        WHERE household_id=%s ORDER BY id LIMIT 1
                    """, (data["selected"]["id"],)).fetchone()
                    data["self_person_id"] = primary["id"] if primary else None
                data["archived_people"] = conn.execute("""
                    SELECT id, name FROM income_optimizer.people
                    WHERE household_id=%s AND archived ORDER BY lower(name), id
                """, (data["selected"]["id"],)).fetchall()
        return jsonify(data)

    @app.post("/api/v1/households")
    def add_household():
        if cloud:
            return jsonify(error="Your private household is created at sign-in."), 409
        name = label(body().get("name", ""), "a household name")
        with ledger() as conn:
            row = conn.execute(
                "INSERT INTO income_optimizer.households(name) VALUES (%s) RETURNING id", (name,),
            ).fetchone()
        return jsonify(row), 201

    @app.post("/api/v1/households/<household>/people")
    def add_person(household):
        name = label(body().get("name", ""), "a name")
        with ledger() as conn:
            if cloud and not conn.execute("""
                SELECT 1 FROM income_optimizer.households WHERE id=%s AND owner_id=%s
            """, (key(household), g.user_id)).fetchone():
                raise InputError("That household was not found.")
            row = conn.execute("""
                INSERT INTO income_optimizer.people(household_id, name)
                SELECT id, %s FROM income_optimizer.households WHERE id = %s RETURNING id
            """, (name, key(household))).fetchone()
        if row is None:
            raise InputError("That household was not found.")
        return jsonify(row), 201

    @app.route("/api/v1/households/<household>/income-sources", methods=["GET", "POST"], defaults={"kind": "income"})
    @app.route("/api/v1/households/<household>/expense-tags", methods=["GET", "POST"], defaults={"kind": "expense"})
    def saved_labels(household, kind):
        fields = body() if request.method == "POST" else request.args
        category = fields.get("category")
        if category not in ENTRY_TABLES[kind][3]:
            raise InputError("Choose an income category." if kind == "income" else "Choose an expense category.")
        table = "income_sources" if kind == "income" else "expense_tags"
        identifier = sql.Identifier("income_optimizer", table)
        household_id = key(household)
        with ledger() as conn:
            if cloud and not conn.execute("""
                SELECT row_security_active(to_regclass(%s)) AS safe
            """, ("income_optimizer." + table,)).fetchone()["safe"]:
                raise AuthUnavailable
            owner_clause = " AND owner_id = nullif(current_setting('income.user_id',true),'')::uuid" if cloud else ""
            if not conn.execute(
                "SELECT 1 FROM income_optimizer.households WHERE id = %s" + owner_clause, (household_id,)
            ).fetchone():
                raise InputError("That household was not found.")
            if request.method == "POST":
                name = label(conn.execute("SELECT income_optimizer.normalize_source(%s) AS name",
                    (label(fields.get("name", ""), "a source name"),)).fetchone()["name"], "a source name")
                row = conn.execute(sql.SQL("""
                    INSERT INTO {} (household_id, category, name)
                    VALUES (%s, %s, %s)
                    ON CONFLICT (household_id, category, lower(name)) DO NOTHING
                    RETURNING name
                """).format(identifier), (household_id, category, name)).fetchone()
                if row is not None:
                    return jsonify(row), 201
                return jsonify(conn.execute(sql.SQL("""
                    SELECT name FROM {}
                    WHERE household_id = %s AND category = %s AND lower(name) = lower(%s)
                """).format(identifier), (household_id, category, name)).fetchone())
            rows = conn.execute(sql.SQL("""
                SELECT name FROM {}
                WHERE household_id = %s AND category = %s ORDER BY lower(name)
            """).format(identifier), (household_id, category)).fetchall()
            return jsonify(sources=[row["name"] for row in rows])

    @app.post("/api/v1/households/<household>/people/<person>/<action>")
    def change_person(household, person, action):
        if action not in ("archive", "restore", "rename"):
            return jsonify(error="Unknown household member action."), 404
        values = body()
        if action == "archive" and values.get("confirm") != "yes":
            raise InputError("Confirm before removing this household member.")
        household_id, person_id = key(household), key(person)
        with ledger() as conn:
            # Room membership is not permission to archive someone. This check and
            # the restrictive SQL policy both require the original household owner.
            if cloud and not conn.execute("""
                SELECT 1 FROM income_optimizer.households WHERE id=%s AND owner_id=%s
            """, (household_id, g.user_id)).fetchone():
                raise InputError("That household member was not found.")
            if action == "rename":
                name = label(values.get("name", ""), "a name")
                row = conn.execute("""
                    UPDATE income_optimizer.people SET name=%s
                    WHERE household_id=%s AND id=%s AND NOT archived RETURNING id
                """, (name, household_id, person_id)).fetchone()
            else:
                row = conn.execute("""
                    UPDATE income_optimizer.people SET archived=%s
                    WHERE household_id=%s AND id=%s
                      AND (%s OR NOT %s OR id <> (
                          SELECT min(id) FROM income_optimizer.people WHERE household_id=%s
                      ))
                    RETURNING id
                """, (action == "archive", household_id, person_id, action == "restore",
                      cloud, household_id)).fetchone()
        if row is None:
            raise InputError("That household member was not found.")
        return jsonify(saved=True)

    def expense_write_scope(conn, household, kind):
        if kind == "expense" and cloud and not conn.execute("""
            SELECT 1 FROM income_optimizer.households WHERE id=%s AND owner_id=%s
        """, (household, g.user_id)).fetchone():
            raise InputError("That household was not found.")

    def saved_source(conn, household_id, kind, category, value):
        """Require a registered source in the same household and category."""
        if category not in ENTRY_TABLES[kind][3]:
            raise InputError(f"Choose an {kind} category.")
        name = label(value, f"a saved {kind} source")
        table = "income_sources" if kind == "income" else "expense_tags"
        if cloud and not conn.execute("""
            SELECT row_security_active(to_regclass(%s)) AS safe
        """, ("income_optimizer." + table,)).fetchone()["safe"]:
            raise AuthUnavailable
        source = conn.execute(sql.SQL("""
            SELECT name FROM {}
            WHERE household_id=%s AND category=%s AND lower(name)=lower(income_optimizer.normalize_source(%s))
        """).format(sql.Identifier("income_optimizer", table)), (household_id, category, name)).fetchone()
        if source is None:
            raise InputError(f"Choose a saved {kind} source or add it to your source list first.")
        return source["name"]

    def saved_record_fields(conn, household_id, kind, fields):
        field = "note" if kind == "income" else "tag"
        return fields | {field: saved_source(conn, household_id, kind, fields.get("category"), fields.get(field, ""))}

    def record_request(conn, household_id, action, fields):
        """Reserve a receipt in the same transaction as the write.

        INSERT ... ON CONFLICT waits for a competing transaction to complete.
        A failed write rolls back its receipt; a committed write is replayed
        without repeating it, even if the original response never arrived.
        """
        operation_key = request.headers.get("Idempotency-Key")
        if operation_key is None:
            # Old clients remain usable, but only keyed writes are replay-safe.
            return False
        if not re.fullmatch(r"[A-Za-z0-9._:-]{1,128}", operation_key):
            raise InputError("Invalid record request ID.")
        if cloud and not conn.execute("""
            SELECT row_security_active(to_regclass('income_optimizer.record_request_receipts')) AS safe
        """).fetchone()["safe"]:
            raise AuthUnavailable
        if not conn.execute("""
            SELECT 1 FROM income_optimizer.households WHERE id=%s
        """ + (" AND owner_id=%s" if cloud else ""), (household_id, g.user_id) if cloud else (household_id,)).fetchone():
            raise InputError("That household was not found.")
        fingerprint = hashlib.sha256(json.dumps([action, fields], sort_keys=True,
            separators=(",", ":")).encode("utf-8")).hexdigest()
        inserted = conn.execute("""
            INSERT INTO income_optimizer.record_request_receipts (household_id, operation_key, operation_hash)
            VALUES (%s, %s, %s) ON CONFLICT (household_id, operation_key) DO NOTHING
            RETURNING operation_hash
        """, (household_id, operation_key, fingerprint)).fetchone()
        if inserted:
            return False
        existing = conn.execute("""
            SELECT operation_hash FROM income_optimizer.record_request_receipts
            WHERE household_id=%s AND operation_key=%s
        """, (household_id, operation_key)).fetchone()
        if existing is None:
            raise AuthUnavailable
        if existing["operation_hash"] != fingerprint:
            raise RecordRequestConflict
        return True

    class RecordRequestConflict(Exception):
        pass

    @app.errorhandler(RecordRequestConflict)
    def request_conflict(_error):
        return jsonify(error="That request ID has already been used for a different record change."), 409

    @app.post("/api/v1/households/<household>/records/<kind>")
    def add(household, kind):
        if kind not in (*ENTRY_TABLES, "mileage"):
            return jsonify(error="Unknown record type."), 404
        household_id = key(household)
        with ledger() as conn:
            expense_write_scope(conn, household_id, kind)
            fields = body()
            if record_request(conn, household_id, kind + "/add", fields):
                return jsonify(saved=True), 201
            if kind in ("income", "expense"):
                fields = saved_record_fields(conn, household_id, kind, fields)
            add_record(conn, fields, household_id, kind, warn_duplicate=True)
        return jsonify(saved=True), 201

    @app.post("/api/v1/households/<household>/records/<kind>/update")
    def update(household, kind):
        if kind not in (*ENTRY_TABLES, "mileage"):
            return jsonify(error="Unknown record type."), 404
        household_id = key(household)
        with ledger() as conn:
            expense_write_scope(conn, household_id, kind)
            fields = body()
            if record_request(conn, household_id, kind + "/update", fields):
                return jsonify(updated=True)
            if kind in ("income", "expense"):
                fields = saved_record_fields(conn, household_id, kind, fields)
            update_record(conn, fields, household_id, kind, warn_duplicate=True)
        return jsonify(updated=True)

    @app.post("/api/v1/households/<household>/records/<kind>/remove")
    def remove(household, kind):
        if kind not in (*ENTRY_TABLES, "mileage"):
            return jsonify(error="Unknown record type."), 404
        household_id = key(household)
        with ledger() as conn:
            fields = body()
            if record_request(conn, household_id, kind + "/remove", fields):
                return jsonify(removed=True)
            remove_record(conn, fields, household_id, kind)
        return jsonify(removed=True)

    def reminder_date():
        today = datetime.now(timezone.utc).date()
        as_of = day(request.args.get("as_of", today.isoformat()))
        if abs((as_of - today).days) > 1:
            raise InputError("Choose your current local date.")
        return as_of

    @app.route("/api/v1/households/<household>/reminders", methods=["GET", "POST"])
    def reminders(household):
        household_id = key(household)
        with ledger() as conn:
            if request.method == "GET":
                return jsonify(list_reminders(conn, household_id, reminder_date()))
            if not reminders_configured(conn):
                return jsonify(error="Reminders aren’t enabled."), 404
            fields = body()
            if fields.get("kind") in ("income", "expense") and fields.get("record_category"):
                fields["matching_note"] = saved_source(conn, household_id, fields["kind"],
                    fields["record_category"], fields.get("matching_note", ""))
            create_reminder(conn, household_id, fields, reminder_date())
        return jsonify(saved=True), 201

    @app.post("/api/v1/households/<household>/reminders/<reminder>/<action>")
    def reminder_change(household, reminder, action):
        if action not in ("skip", "remove"):
            return jsonify(error="Unknown reminder action."), 404
        with ledger() as conn:
            if not reminders_configured(conn):
                return jsonify(error="Reminders aren’t enabled."), 404
            change_reminder(conn, key(household), reminder, action, body(), reminder_date())
        return jsonify(saved=True)

    @app.get("/healthz")
    def healthz():
        # Liveness only. Do not expose account or database details.
        return ("", 204)

    @app.get("/")
    def index():
        if not (DIST / "index.html").is_file():
            return "The Expo website has not been built. Run npm run build:web in frontend.", 503
        return send_from_directory(DIST, "index.html")

    @app.get("/privacy")
    def public_privacy():
        return send_from_directory(PUBLIC_STATIC, "privacy.html")

    @app.get("/terms")
    def public_terms():
        return send_from_directory(PUBLIC_STATIC, "terms.html")

    @app.get("/account-deletion")
    def public_account_deletion():
        return send_from_directory(PUBLIC_STATIC, "account-deletion.html")

    @app.get("/native-security-check")
    def native_security_check():
        # Auth protection must remain enforced by Supabase, never by the
        # client. This small page only provides a real, hosted widget.
        site_key = os.getenv("EXPO_PUBLIC_TURNSTILE_SITE_KEY", "")
        if not cloud or not isinstance(release, PublicRelease) or not re.fullmatch(r"[A-Za-z0-9_-]{10,100}", site_key):
            return ("Native security check is unavailable.", 404)
        response = app.make_response(render_template_string("""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Income Optimizer security check</title><style>
body{margin:0;font:14px system-ui,sans-serif;background:white;color:#272239}
#challenge-status{margin:0;padding:4px}#challenge{width:100%}
</style><script defer src="/static/native-security-check.js"></script></head>
<body><div id="challenge" data-site-key="{{ key }}"></div><p id="challenge-status" aria-live="polite"></p></body></html>""", key=site_key))
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/<path:asset>")
    def static_asset(asset):
        return send_from_directory(DIST, asset)


    return app


def create_invite_release():
    return create_api(release=load_invite_release(PUBLIC_STATIC))


def create_owner_preview():
    """Fail closed if preview mode is started without its single allowed user."""
    return create_api(owner_preview=True)


if __name__ == "__main__":
    try:
        api = create_api()
    except RuntimeError as exc:
        raise SystemExit(str(exc)) from exc
    print("Income Optimizer API listening on http://127.0.0.1:5051", flush=True)
    serve(api, host="127.0.0.1", port=5051, clear_untrusted_proxy_headers=True)
