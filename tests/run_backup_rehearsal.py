"""Encrypted backup/restore and stale-account gate on fictional local data."""
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid

import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = (
    "schema", "cloud_auth", "preview_consent", "benefits_household_state", "benefits_review_dismissals",
    "ledger_record_updates", "entry_reminders", "income_sources",
    "sunday_reminder_check", "household_person_archive", "profile_member_names",
    "expense_tags", "expected_entry_matching", "sunday_rolling_lookback",
    "mileage_vehicle_labels", "weekly_mileage_totals", "income_source_backfill",
    "expense_source_backfill", "canonical_saved_sources", "private_household_ownership",
    "record_request_receipts", "account_deletion_requests",
)


def main():
    if (os.getenv("PGHOST") not in ("127.0.0.1", "localhost", "::1")
            or any(os.getenv(name) for name in ("PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE"))):
        raise RuntimeError("Backup rehearsal requires isolated local PostgreSQL.")
    a, b = uuid.uuid4(), uuid.uuid4()
    suffix = uuid.uuid4().hex
    source = "income_backup_" + suffix + "_test"
    restoration = "income_restore_" + suffix + "_test"
    damaged = "income_restore_" + suffix + "_damaged_test"
    with closing(psycopg.connect(dbname="postgres", autocommit=True)) as admin, tempfile.TemporaryDirectory() as tmp:
        admin.execute("""
            DO $$ BEGIN
                IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
                IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
                IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='income_cloud') THEN CREATE ROLE income_cloud NOLOGIN; END IF;
            END $$;
        """)
        for db in (source, restoration, damaged):
            admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(db)))
        try:
            with closing(psycopg.connect(dbname=source, autocommit=True)) as fixture:
                for name in MIGRATIONS:
                    fixture.execute((ROOT / "db" / (name + ".sql")).read_text())
                for owner, gross in ((a,"12.50"),(b,"123.50")):
                    house = fixture.execute("INSERT INTO income_optimizer.households(name,owner_id) VALUES ('Fictional QA',%s) RETURNING id",(owner,)).fetchone()[0]
                    person = fixture.execute("INSERT INTO income_optimizer.people(household_id,name) VALUES (%s,'Fixture') RETURNING id",(house,)).fetchone()[0]
                    fixture.execute("INSERT INTO income_optimizer.income_sources VALUES (%s,'gig','Fictional')",(house,))
                    fixture.execute("INSERT INTO income_optimizer.income_entries(person_id,received_on,kind,amount,source) VALUES (%s,'2026-12-01','gig',%s,'Fictional')",(person,gross))
                before=fixture.execute("SELECT count(*),sum(amount) FROM income_optimizer.income_entries").fetchone()
            with tempfile.TemporaryDirectory(dir=tmp) as d:
                key = Path(d) / "fixture.key"
                output = Path(d) / "backup.pgdump.age"
                bad = Path(d) / "tampered.pgdump.age"
                snapshot = Path(d) / "current.json"
                subprocess.run(["age-keygen","-o",str(key)], check=True, capture_output=True)
                recipient = subprocess.check_output(["age-keygen","-y",str(key)],text=True).strip()
                env = os.environ | {"PGDATABASE":source}
                args = ["bash",str(ROOT/"scripts/backup-ledger.sh"),os.environ["PGHOST"]+"/"+source,recipient,str(output)]
                subprocess.run(args, env=env, check=True)
                assert output.read_bytes().startswith(b"age-encryption.org/v1")
                assert subprocess.run(args, env=env, capture_output=True).returncode != 0
                assert subprocess.run(args[:2]+["wrong/database"]+args[3:], env=env,capture_output=True).returncode != 0
                print("PASS: encrypted backup; mismatched source and overwrite refused")
                restore = ["bash",str(ROOT/"scripts/rehearse-ledger-restore.sh"),str(output),str(key)]
                subprocess.run(restore,env=os.environ|{"PGDATABASE":restoration},check=True)
                assert subprocess.run(restore,env=os.environ|{"PGDATABASE":restoration},capture_output=True).returncode != 0
                with closing(psycopg.connect(dbname=restoration)) as restored:
                    after=restored.execute("SELECT count(*),sum(amount) FROM income_optimizer.income_entries").fetchone()
                    assert after==before
                    assert restored.execute("SELECT count(*) FROM pg_policies WHERE schemaname='income_optimizer' AND policyname='deletion_active_account'").fetchone()[0]==13
                print("PASS: restored exact fictional totals and restrictive policies; second restore refused")
                snapshot.write_text(json.dumps({"captured_at":datetime.now(timezone.utc).isoformat(),
                    "active_user_ids":[str(a),str(b)],"pending_user_ids":[],"tombstone_hashes":[]}))
                gate = [sys.executable,str(ROOT/"scripts/check-restored-ledger.py"),str(snapshot)]
                subprocess.run(gate,env=os.environ|{"PGDATABASE":restoration},check=True)
                snapshot.write_text(json.dumps({"captured_at":datetime.now(timezone.utc).isoformat(),
                    "active_user_ids":[str(b)],"pending_user_ids":[],
                    "tombstone_hashes":[hashlib.sha256(str(a).encode()).hexdigest()]}))
                assert subprocess.run(gate,env=os.environ|{"PGDATABASE":restoration}).returncode==1
                print("PASS: older backup containing a deleted account is blocked from recovery")
                raw=bytearray(output.read_bytes());raw[-4]^=1;bad.write_bytes(raw)
                assert subprocess.run(restore[:2]+[str(bad),str(key)],env=os.environ|{"PGDATABASE":damaged},capture_output=True).returncode!=0
                with closing(psycopg.connect(dbname=damaged)) as empty:
                    assert empty.execute("SELECT to_regnamespace('income_optimizer') IS NULL").fetchone()[0]
                print("PASS: tampered encrypted backup rejected before restoration")
        finally:
            for db in (source, restoration, damaged):
                admin.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(db)))


if __name__ == "__main__":
    main()
