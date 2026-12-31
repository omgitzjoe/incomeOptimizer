"""Run integration tests on a disposable PostgreSQL server with no production dependencies."""

from contextlib import closing
import os
from pathlib import Path
import subprocess
import sys
import uuid

import psycopg
from psycopg import sql


def main():
    loopback = ("", "localhost", "127.0.0.1", "::1")
    if (os.getenv("PGHOST", "") not in loopback
            or os.getenv("PGHOSTADDR", "") not in loopback
            or os.getenv("PGSERVICE") or os.getenv("PGSERVICEFILE")):
        raise RuntimeError("Tests require an isolated local PostgreSQL server.")
    failed = False
    prefix = "income_ci_" + uuid.uuid4().hex[:12]
    with closing(psycopg.connect(dbname="postgres", autocommit=True)) as admin:
        admin.execute("""
            DO $$ BEGIN
                IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
                IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
                IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'income_cloud') THEN
                    CREATE ROLE income_cloud NOLOGIN;
                END IF;
            END $$;
        """)
        for target, test_files in (
            ("web", ["db/schema.sql", "db/entry_reminders.sql", "db/sunday_reminder_check.sql", "db/household_person_archive.sql", "db/profile_member_names.sql", "db/expense_tags.sql", "db/expected_entry_matching.sql", "db/sunday_rolling_lookback.sql", "db/mileage_vehicle_labels.sql", "db/weekly_mileage_totals.sql"]),
            ("expo", ["db/schema.sql", "db/demo.sql", "tests/demo_checks.sql", "db/entry_reminders.sql", "db/income_sources.sql", "db/sunday_reminder_check.sql", "db/household_person_archive.sql", "db/profile_member_names.sql", "db/expense_tags.sql", "db/expected_entry_matching.sql", "tests/sunday_rolling_fixture.sql", "db/sunday_rolling_lookback.sql", "tests/sunday_rolling_migration_checks.sql", "db/mileage_vehicle_labels.sql", "tests/weekly_mileage_fixture.sql", "db/weekly_mileage_totals.sql", "db/income_source_backfill.sql", "db/expense_source_backfill.sql", "db/canonical_saved_sources.sql", "db/record_request_receipts.sql", "tests/sunday_reminder_checks.sql"]),
            ("cloud", ["db/schema.sql", "db/cloud_auth.sql", "db/preview_consent.sql", "db/benefits_household_state.sql", "db/benefits_review_dismissals.sql", "db/ledger_record_updates.sql", "db/entry_reminders.sql", "db/income_sources.sql", "db/sunday_reminder_check.sql", "db/household_person_archive.sql", "db/profile_member_names.sql", "db/expense_tags.sql", "db/expected_entry_matching.sql", "db/sunday_rolling_lookback.sql", "db/mileage_vehicle_labels.sql", "db/weekly_mileage_totals.sql", "db/income_source_backfill.sql", "db/expense_source_backfill.sql", "db/canonical_saved_sources.sql", "db/private_household_ownership.sql", "db/record_request_receipts.sql", "db/account_deletion_requests.sql", "db/public_runtime.sql"]),
        ):
            database = f"{prefix}_{target}_test"
            admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(database)))
            try:
                with closing(psycopg.connect(dbname=database, autocommit=True)) as db:
                    for path in test_files:
                        db.execute(Path(path).read_text())
                env = os.environ | {"PGDATABASE": database, "INCOME_EXPO_DEMO": "1", "INCOME_EXPO_CLOUD": ""}
                modules = {
                    "web": ("test_web.py",),
                    "expo": ("test_expo_api.py", "test_household_regressions.py", "test_release_edges.py", "test_record_requests.py"),
                    "cloud": ("test_cloud_auth.py", "test_source_cloud.py", "test_receipt_cloud.py", "test_account_deletion.py", "test_security_headers.py", "test_release_gate.py"),
                }
                for pattern in modules[target]:
                    result = subprocess.run([sys.executable, "-m", "unittest", "discover", "-v", "-s", "tests", "-p", pattern],
                                   check=False, env=env)
                    failed |= result.returncode != 0
            finally:
                admin.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(database)))

    if failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
