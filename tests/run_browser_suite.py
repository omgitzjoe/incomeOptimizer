"""Exercise built Expo bundles against mocked services and disposable real PostgreSQL.
Never run this against a deployed URL or connect to a remote database.
"""
from contextlib import closing, ExitStack
import os
from pathlib import Path
import subprocess
import sys
import time
from urllib.request import urlopen
from uuid import uuid4

import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = (
    "schema", "demo", "entry_reminders", "income_sources",
    "sunday_reminder_check", "household_person_archive", "profile_member_names",
    "expense_tags", "expected_entry_matching", "sunday_rolling_lookback",
    "mileage_vehicle_labels", "weekly_mileage_totals", "income_source_backfill",
    "expense_source_backfill", "canonical_saved_sources", "record_request_receipts",
)
SUITES = ("form_submission_smoke", "account_privacy_smoke", "first_run_smoke", "expected_entries_smoke",
          "recent_groups_smoke", "printable_month_smoke", "browser_smoke", "retry_after_commit_smoke")


def require_local_postgres():
    loopback = ("", "localhost", "127.0.0.1", "::1")
    if (os.getenv("PGHOST", "") not in loopback
            or os.getenv("PGHOSTADDR", "") not in loopback
            or os.getenv("PGSERVICE") or os.getenv("PGSERVICEFILE")):
        raise RuntimeError("Browser tests require an isolated local PostgreSQL server.")


def wait_for_server(url, process):
    for _ in range(100):
        if process.poll() is not None:
            raise RuntimeError(f"Fixture server exited before {url} was ready")
        try:
            with urlopen(url, timeout=1) as response:
                if response.status in (200, 204):
                    return
        except OSError:
            time.sleep(.1)
    raise RuntimeError(f"Fixture server did not become ready: {url}")


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def main():
    require_local_postgres()
    os.chdir(ROOT)
    for bundle in ("dist", "dist-auth-test"):
        if not (ROOT/"frontend"/bundle/"index.html").is_file():
            raise RuntimeError(f"Build frontend/{bundle} before running browser tests.")
    name = "income_browser_"+uuid4().hex[:12]+"_demo"
    env = os.environ | {"PGDATABASE":name, "INCOME_EXPO_DEMO":"1", "INCOME_EXPO_CLOUD":"",
                        "PLAYWRIGHT_MODULE":str(ROOT/"frontend/node_modules/playwright")}
    # Force fixture origins: never inherit an operator's preview URL.
    for key in ("DEMO_TEST_ORIGIN", "IO_TEST_ORIGIN"):
        env[key] = "http://127.0.0.1:5052"
    failed = []
    with closing(psycopg.connect(dbname="postgres", autocommit=True)) as admin:
        admin.execute("""
            DO $$ BEGIN
                IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
                IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
                IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'income_cloud') THEN CREATE ROLE income_cloud NOLOGIN; END IF;
            END $$;
        """)
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        try:
            with closing(psycopg.connect(dbname=name,autocommit=True)) as db:
                for migration in MIGRATIONS:
                    db.execute((ROOT/"db"/(migration+".sql")).read_text())
            with ExitStack() as stack:
                for port,bundle in ((5052,"dist"),(5053,"dist"),(5054,"dist-auth-test")):
                    process=subprocess.Popen([sys.executable,"-m","http.server",str(port),"--bind","127.0.0.1","-d",str(ROOT/"frontend"/bundle)],env=env)
                    stack.callback(stop,process)
                    wait_for_server(f"http://127.0.0.1:{port}/",process)
                api=subprocess.Popen([sys.executable,"expo_api.py"],env=env)
                stack.callback(stop,api)
                wait_for_server("http://127.0.0.1:5051/healthz",api)
                for suite in SUITES:
                    print(f"Running {suite}",flush=True)
                    result=subprocess.run(["node",str(ROOT/"tests"/(suite+".mjs"))],env=env)
                    if result.returncode:
                        failed.append(suite)
        finally:
            admin.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(name)))
    if failed:
        print("Failed browser suites:",", ".join(failed),file=sys.stderr)
        raise SystemExit(1)
    print(f"All {len(SUITES)} browser suites passed.")


if __name__=="__main__":
    main()
