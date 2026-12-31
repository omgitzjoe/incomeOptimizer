"""Optional release integration suite using real standalone Supabase Auth.

Starts its own disposable PostgreSQL, SMTP sink and Auth provider on loopback.
Never reads production configuration, uses a hosted Auth service, or writes to
a caller-provided database. See tests/README.md for prerequisites.
"""
from argparse import ArgumentParser
from contextlib import ExitStack, closing
from datetime import datetime, timezone
import base64
import email
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import patch
import urllib.error
import urllib.request

import psycopg
from aiosmtpd.controller import Controller

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))
from expo_api import create_api  # noqa: E402

CLOUD_SCHEMA = (
    "schema", "cloud_auth", "preview_consent", "benefits_household_state", "benefits_review_dismissals",
    "ledger_record_updates", "entry_reminders", "income_sources",
    "sunday_reminder_check", "household_person_archive", "profile_member_names",
    "expense_tags", "expected_entry_matching", "sunday_rolling_lookback",
    "mileage_vehicle_labels", "weekly_mileage_totals", "income_source_backfill",
    "expense_source_backfill", "canonical_saved_sources",
    "private_household_ownership", "record_request_receipts",
    "account_deletion_requests",
)
SAFE_ENV_KEYS = ("PATH", "SYSTEMROOT", "WINDIR", "LANG", "LC_ALL", "TMPDIR")


def available_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def stop_process(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=5)


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--auth-bin", required=True, type=Path,
                        help="Standalone Supabase Auth executable next to its migrations/ folder")
    parser.add_argument("--postgres-bin", required=True, type=Path,
                        help="Directory containing initdb and pg_ctl")
    parser.add_argument("--chrome-bin", type=Path,
                        help="Optional Chromium executable (also requires fixture web bundle)")
    args = parser.parse_args()
    auth_bin = args.auth_bin.resolve()
    postgres_bin = args.postgres_bin.resolve()
    if not auth_bin.is_file() or not (auth_bin.parent / "migrations").is_dir():
        parser.error("Provide the extracted Auth release binary and its migrations.")
    if not all((postgres_bin / name).is_file() for name in ("initdb", "pg_ctl")):
        parser.error("PostgreSQL server tools were not found.")
    if args.chrome_bin and not (REPO / "frontend/dist-real-auth/index.html").is_file():
        parser.error("Build the fixture web bundle first; see tests/README.md.")

    with ExitStack() as stack:
        root = Path(stack.enter_context(TemporaryDirectory(prefix="income-auth-test-")))
        env = {key: os.environ[key] for key in SAFE_ENV_KEYS if key in os.environ}
        env["HOME"] = str(root)
        stack.enter_context(patch.dict(os.environ, env, clear=True))
        pgport = available_port()
        dbdir = root / "pg"
        pglog = root / "pg.log"
        subprocess.run([str(postgres_bin / "initdb"), "-D", str(dbdir),
                        "-A", "trust", "-U", "postgres"], env=env,
                       stdout=subprocess.DEVNULL, check=True)
        pgctl = str(postgres_bin / "pg_ctl")
        subprocess.run([pgctl, "-D", str(dbdir), "-o",
                        f"-p {pgport} -h 127.0.0.1 -k ''", "-l", str(pglog), "start"],
                       env=env, stdout=subprocess.DEVNULL, check=True)
        stack.callback(subprocess.run, [pgctl, "-D", str(dbdir), "stop", "-m", "fast"],
                       env=env, stdout=subprocess.DEVNULL, check=False)

        db_connect = psycopg.connect
        def local_db(dbname, **options):
            # An explicit loopback host, fresh cluster and no inherited DSN.
            return db_connect(host="127.0.0.1", hostaddr="127.0.0.1", port=pgport, user="postgres",
                              dbname=dbname, sslmode="disable", **options)

        with closing(local_db("postgres", autocommit=True)) as conn:
            conn.execute("CREATE DATABASE fixture_ledger")
            conn.execute("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE income_cloud NOLOGIN;")
        with closing(local_db("fixture_ledger", autocommit=True)) as conn:
            conn.execute("CREATE SCHEMA auth; ALTER DATABASE fixture_ledger SET search_path TO auth, public")
        with closing(local_db("fixture_ledger", autocommit=True)) as conn:
            for name in CLOUD_SCHEMA:
                conn.execute((REPO / "db" / (name + ".sql")).read_text())

        mail = []
        class Sink:
            async def handle_DATA(self, _server, _session, envelope):
                mail.append((envelope.rcpt_tos, email.message_from_bytes(envelope.content)))
                return "250 OK"

        class Templates(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"<html><body>Your test code: {{ .Token }}</body></html>")
            def log_message(self, *_args):
                pass

        smtp = Controller(Sink(), hostname="127.0.0.1", port=available_port())
        smtp.start()
        stack.callback(smtp.stop)
        templates = ThreadingHTTPServer(("127.0.0.1", 0), Templates)
        Thread(target=templates.serve_forever, daemon=True).start()
        stack.callback(templates.server_close)
        stack.callback(templates.shutdown)
        template_url = f"http://127.0.0.1:{templates.server_port}"
        authport = available_port()
        auth_url = f"http://127.0.0.1:{authport}"
        authenv = env | {
            "GOTRUE_SITE_URL": template_url, "API_EXTERNAL_URL": auth_url,
            "GOTRUE_API_HOST": "127.0.0.1", "GOTRUE_API_PORT": str(authport),
            "GOTRUE_DB_DRIVER": "postgres",
            "GOTRUE_DB_DATABASE_URL": f"postgres://postgres@127.0.0.1:{pgport}/fixture_ledger?sslmode=disable",
            "GOTRUE_DB_NAMESPACE": "auth", "GOTRUE_JWT_SECRET": secrets.token_hex(32),
            "GOTRUE_JWT_AUD": "authenticated", "GOTRUE_JWT_DEFAULT_GROUP_NAME": "authenticated",
            "GOTRUE_JWT_ADMIN_ROLES": "service_role",
            "GOTRUE_EXTERNAL_EMAIL_ENABLED": "true", "GOTRUE_MAILER_AUTOCONFIRM": "false",
            "GOTRUE_SMTP_HOST": "127.0.0.1", "GOTRUE_SMTP_PORT": str(smtp.port),
            "GOTRUE_SMTP_ADMIN_EMAIL": "fixture@example.test", "GOTRUE_SMTP_MAX_FREQUENCY": "0s",
            "GOTRUE_MAILER_OTP_LENGTH": "6", "GOTRUE_MAILER_TEMPLATES_CONFIRMATION": template_url + "/confirmation",
            "GOTRUE_MAILER_TEMPLATES_RECOVERY": template_url + "/recovery",
            "GOTRUE_RATE_LIMIT_EMAIL_SENT": "100", "GOTRUE_PASSWORD_MIN_LENGTH": "8",
            "GOTRUE_DISABLE_SIGNUP": "false",
        }
        log = stack.enter_context(open(root / "auth.log", "w"))
        subprocess.run([str(auth_bin), "migrate"], cwd=auth_bin.parent, env=authenv,
                       check=True, stdout=log, stderr=log)

        def request(path, body=None, token=None, method=None):
            headers = {"Content-Type": "application/json"}
            if token:
                headers["Authorization"] = "Bearer " + token
            req = urllib.request.Request(auth_url + path, data=None if body is None else json.dumps(body).encode(),
                                         headers=headers, method=method)
            try:
                with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=5) as result:
                    return result.status, json.loads(result.read() or b"{}")
            except urllib.error.HTTPError as exc:
                return exc.code, json.loads(exc.read() or b"{}")

        def start_auth(disable_signup=False):
            process = subprocess.Popen([str(auth_bin), "serve"], cwd=auth_bin.parent,
                env=authenv | {"GOTRUE_DISABLE_SIGNUP": str(disable_signup).lower()}, stdout=log, stderr=log)
            stack.callback(stop_process, process)
            for _ in range(200):
                if process.poll() is not None:
                    raise RuntimeError("Fixture Auth server stopped before becoming healthy.")
                try:
                    if request("/health")[0] == 200:
                        return process
                except OSError:
                    pass
                time.sleep(.1)
            raise RuntimeError("Fixture Auth service did not become healthy.")

        def require_status(result, expected, label):
            status, data = result
            assert status == expected, (label, status, data.get("error_code", ""))
            return data

        def reject(result, label):
            assert result[0] in (400, 401, 403, 422), (label, result[0])

        def otp(address, after):
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                for recipients, message in mail[after:]:
                    if address in recipients:
                        content = " ".join(part.get_payload(decode=True).decode(errors="replace")
                            for part in message.walk() if part.get_content_type() in ("text/html", "text/plain"))
                        match = re.search(r"Your test code:\s*(\d{6})", content)
                        assert match, "Captured email lacked the six-digit code."
                        return match.group(1)
                time.sleep(.1)
            raise AssertionError("No test mail received.")

        def login(address, password):
            return require_status(request("/token?grant_type=password", {"email":address, "password":password}), 200, "login")

        def verify_code(address, code, kind):
            wrong = "000000" if code != "000000" else "000001"
            reject(request("/verify", {"email":address, "token":wrong, "type":kind}), "wrong code")
            result = require_status(request("/verify", {"email":address,"token":code,"type":kind}), 200, "verify")
            reject(request("/verify", {"email":address,"token":code,"type":kind}), "reused code")
            return result

        def passed(text):
            print("PASS", text, flush=True)

        process = start_auth()
        passed("Real, isolated local Supabase Auth service started")
        password, new_password = "Fixture-" + secrets.token_hex(8), "Reset-" + secrets.token_hex(8)
        alice, bob = "alice@example.test", "bob@example.test"
        accounts = {}
        for address in (alice, bob):
            start = len(mail)
            signup = require_status(request("/signup", {"email":address,"password":password}), 200, "signup")
            assert not signup.get("access_token")
            reject(request("/token?grant_type=password", {"email":address,"password":password}), "unconfirmed login")
            verify_code(address, otp(address, start), "email")
            accounts[address] = login(address, password)
            passed(address + ": verified signup, incorrect/reused code rejected, signed in")
        assert accounts[alice]["user"]["id"] != accounts[bob]["user"]["id"]

        # Test production verification logic with a real JWT and provider user
        # request; only map the fixture HTTPS hostname onto the loopback server.
        original_request = urllib.request.Request
        def auth_request(url, *a, **kw):
            assert url == "https://fixture.supabase.co/auth/v1/user"
            return original_request(auth_url + "/user", *a, **kw)
        def ledger_connection(_dsn, **options):
            assert options.pop("sslmode") == "verify-full"
            options.pop("sslrootcert"); options.pop("gssencmode")
            conn = local_db("fixture_ledger", **options)
            conn.execute("SET ROLE income_cloud")
            return conn

        config = {
            "INCOME_EXPO_CLOUD":"1", "INCOME_EXPO_DEMO":"",
            "SUPABASE_URL":"https://fixture.supabase.co", "SUPABASE_PUBLISHABLE_KEY":"sb_publishable_fixture",
            "INCOME_DATABASE_URL":"fixture-only", "INCOME_DATABASE_CA":"fixture-only",
            "INCOME_APP_HOST":"ledger.test", "INCOME_ACCOUNT_DELETION":"1",
        }
        with patch.dict(os.environ, config, clear=True), patch("cloud_auth.Request", side_effect=auth_request), \
                patch("expo_api.psycopg.connect", side_effect=ledger_connection), \
                patch("expo_api.DIST", REPO / "frontend/dist-real-auth"):
            deleted_session = exercise_ledger(accounts, alice, bob, login, request, otp, verify_code,
                            reject, require_status, passed, password, new_password,
                            args, env, authport, lambda: len(mail))
        # Fulfill the fictional request against the same temporary Auth
        # database. The ONLY administrative JWT is signed by the randomly
        # generated local fixture key; no hosted key is requested or used.
        def b64(data):
            return base64.urlsafe_b64encode(data).rstrip(b"=")
        header = b64(json.dumps({"alg":"HS256","typ":"JWT"}).encode())
        payload = b64(json.dumps({"role":"service_role", "aud":"authenticated",
                                  "iat":int(time.time()), "exp":int(time.time())+120}).encode())
        message = header + b"." + payload
        signature = b64(hmac.new(authenv["GOTRUE_JWT_SECRET"].encode(), message, hashlib.sha256).digest())
        admin_token = (message + b"." + signature).decode()
        target = deleted_session["user"]["id"]
        bob_id = accounts[bob]["user"]["id"]
        result = request("/admin/users/" + target, {"should_soft_delete":False},
                         token=admin_token, method="DELETE")
        assert result[0] in (200,204), ("fixture Auth admin hard delete",result[0])
        with closing(local_db("fixture_ledger")) as conn, conn.transaction():
            assert conn.execute("SELECT income_optimizer.fulfill_account_deletion(%s::uuid)",(target,)).fetchone()[0] is True
            assert conn.execute("SELECT count(*) FROM income_optimizer.households WHERE owner_id=%s::uuid",(target,)).fetchone()[0]==0
            assert conn.execute("SELECT count(*) FROM income_optimizer.households WHERE owner_id=%s::uuid",(bob_id,)).fetchone()[0]==1
            assert conn.execute("SELECT count(*) FROM income_optimizer.account_deletion_requests WHERE user_id=%s::uuid",(target,)).fetchone()[0]==0
        reject(request("/user", token=deleted_session["access_token"]), "deleted Auth session")
        reject(request("/token?grant_type=password",{"email":alice,"password":new_password}),"deleted sign-in")
        passed("Real local Auth admin hard-delete, scoped transactional ledger purge, old session denied and other account preserved")
        stop_process(process)
        start_auth(disable_signup=True)
        reject(request("/signup", {"email":"uninvited@example.test","password":new_password}), "uninvited account")
        reject(request("/signup", {"email":alice,"password":new_password}), "deleted account cannot re-enroll")
        assert login(bob,new_password)["user"]["id"] == accounts[bob]["user"]["id"]
        passed("Invitation-only provider denies unknown and deleted registrations, existing account can still sign in")
        print("All real Auth/ledger checks passed (isolated local services only).", flush=True)


def exercise_ledger(accounts, alice, bob, login, request, otp, verify_code,
                    reject, require_status, passed, password, new_password,
                    args, env, authport, mail_count):
    client = create_api().test_client()
    def call(path, session=None, payload=None, cli=client):
        headers = {"Authorization":"Bearer " + session["access_token"]} if session else {}
        return cli.open("/api/v1" + path, base_url="https://ledger.test",
                        method="GET" if payload is None else "POST", headers=headers, json=payload)
    def check(resp, expected, label):
        assert resp.status_code == expected, (label, resp.status_code)
        return resp.json
    year = datetime.now(timezone.utc).year
    start, end, date = f"{year}-01-01", f"{year}-12-31", f"{year}-01-01"
    period = f"/dashboard?start={start}&end={end}"
    def dash(session, household=None):
        return call(period + ("" if household is None else f"&household={household}"), session)

    check(dash(None), 401, "anonymous")
    check(dash({"access_token":"a.b.c"}), 401, "invalid JWT")
    for session in accounts.values():
        check(call("/account", session, {}), 200, "initialize")
        data = check(dash(session), 200, "empty dashboard")
        assert len(data["households"]) == 1 and not data["income"] and not data["expenses"]
    A, B = accounts[alice], accounts[bob]
    ad, bd = check(dash(A), 200, "A"), check(dash(B), 200, "B")
    aid, bid = ad["selected"]["id"], bd["selected"]["id"]
    ap, bp = ad["rows"][0]["person_id"], bd["rows"][0]["person_id"]
    assert aid != bid and ap != bp
    passed("Distinct authenticated accounts initialize isolated households; invalid sessions denied")

    for session, hid, pid, amount, source, expense in (
        (A,aid,ap,"111.11","Alpha fixture","10.11"),
        (B,bid,bp,"222.22","Beta fixture","20.22"),
    ):
        path = f"/households/{hid}"
        check(call(path + "/income-sources", session, {"category":"gig","name":source}), 201, "source")
        check(call(path + "/expense-tags", session, {"category":"vehicle","name":"Gas fixture"}), 201, "tag")
        check(call(path + "/records/income", session, dict(person=str(pid),date=date,category="gig",amount=amount,note=source)), 201, "income")
        check(call(path + "/records/expense", session, dict(person=str(pid),date=date,category="vehicle",amount=expense,tag="Gas fixture",note=source)), 201, "expense")
        check(call(path + "/records/mileage", session, dict(person=str(pid),date=date,work_miles="20",total_miles="40")), 201, "mileage")
        check(call(path + "/reminders", session, dict(person=str(pid),label="Fixture expectation",kind="income",cadence="weekly",matching_note=source,record_category="gig")), 201, "reminder")
    assert check(dash(A),200,"Alice")["gross"] == "111.11"
    assert check(dash(B),200,"Bob")["gross"] == "222.22"
    passed("Independent ledger entries and totals")

    for attacker,victim,other,pid in ((A,B,bid,bp),(B,A,aid,ap)):
        data = check(dash(victim),200,"victim")
        path = f"/households/{other}"
        check(dash(attacker,other),400,"cross dashboard")
        for suffix in (f"/weekly-sheet?year={year}",f"/history/{year}-01/summary?end={year}-01-31",
                       f"/recent-source-weeks?kind=income&as_of={date}","/income-sources?category=gig",
                       "/expense-tags?category=vehicle","/reminders"):
            check(call(path+suffix,attacker),400,"cross read")
        entry, expense_id = data["income"][0]["id"], data["expenses"][0]["id"]
        for suffix,payload in (
            ("/records/income/remove",{"entry":str(entry),"confirm":"yes"}),
            ("/records/expense/remove",{"entry":str(expense_id),"confirm":"yes"}),
            ("/records/mileage/remove",{"person":str(pid),"date":date,"confirm":"yes"}),
            ("/people",{"name":"Blocked fixture"}),
            ("/income-sources",{"category":"gig","name":"Blocked fixture"}),
            (f"/people/{pid}/rename",{"name":"Blocked fixture"}),
        ):
            check(call(path+suffix,attacker,payload),400,"cross write")
        assert check(dash(victim),200,"unchanged victim")==data
    passed("Cross-account reads, exports, edits, and deletes all denied; no data changed")

    with patch.dict(os.environ, {"INCOME_PREVIEW_OWNER_ID":A["user"]["id"]}):
        preview = create_api(owner_preview=True).test_client()
        check(call(period,B,cli=preview),403,"non-owner preview")
        check(call(period,A,cli=preview),200,"owner preview")
    passed("Owner-preview gate rejects a valid non-owner account")


    for address in (alice,bob):
        before = mail_count()
        require_status(request("/recover", {"email":address}),200,"reset request")
        recovered = verify_code(address, otp(address,before), "recovery")
        require_status(request("/user", {"password":new_password}, token=recovered["access_token"], method="PUT"),200,"reset password")
        reject(request("/token?grant_type=password", {"email":address,"password":password}),"old password")
        fresh=login(address,new_password)
        assert fresh["user"]["id"]==accounts[address]["user"]["id"]
        assert check(dash(fresh),200,"after reset")["gross"]==("111.11" if address==alice else "222.22")
        passed(address+": reset with real email code, wrong/reused code denied, existing ledger retained")

    if args.chrome_bin:
        check(call(f"/households/{aid}/people/{ap}/rename",login(alice,new_password),{"name":"Alpha account"}),200,"rename alpha")
        check(call(f"/households/{bid}/people/{bp}/rename",login(bob,new_password),{"name":"Beta account"}),200,"rename beta")
        from werkzeug.serving import make_server
        port = available_port()
        web=make_server("127.0.0.1",port,client.application,threaded=True)
        Thread(target=web.serve_forever,daemon=True).start()
        try:
            subprocess.run(["node",str(REPO/"tests/real_auth_browser.mjs")],
              cwd=REPO,env=env|{"BETA_TEST_PASSWORD":new_password,"TEST_AUTH_PORT":str(authport),
                    "TEST_APP_PORT":str(port),"CHROME_BIN":str(args.chrome_bin.resolve())},check=True)
        finally:
            web.shutdown()
            web.server_close()
        passed("Real browser sessions and same-tab account switch")

    A,B=login(alice,new_password),login(bob,new_password)
    status=check(call("/account/deletion",A),200,"deletion status")
    assert status["enabled"] and status["status"]=="none"
    check(call("/account/deletion",A,{"confirmation":"wrong"}),400,"bad confirmation")
    pending=check(call("/account/deletion",A,{"confirmation":"DELETE MY ACCOUNT"}),202,"deletion request")
    assert pending["status"]=="pending"
    assert check(call("/account/deletion",A,{"confirmation":"DELETE MY ACCOUNT"}),200,"replay")["status"]=="pending"
    assert check(call("/account/deletion",A),200,"pending status")["status"]=="pending"
    check(dash(A),423,"pending account locked")
    check(call("/account",A,{}),423,"pending recreation blocked")
    assert check(dash(B),200,"unrelated account unchanged")["gross"]=="222.22"
    passed("Real authenticated deletion request is idempotent, locks account, and preserves unrelated ledger")
    return A


if __name__ == "__main__":
    main()
