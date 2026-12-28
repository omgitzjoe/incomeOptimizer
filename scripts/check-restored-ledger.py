#!/usr/bin/env python3
"""Read-only gate for a restored local ledger, never a live database.

Compare with an independently captured, current Auth/deletion snapshot.
A failed gate leaves the restored database isolated; it does not delete records,
recreate users, change permissions, or certify a production recovery.
"""
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
from uuid import UUID

import psycopg


def checked_snapshot(path: Path):
    obj = json.loads(path.read_text())
    if set(obj) != {"captured_at", "active_user_ids", "pending_user_ids", "tombstone_hashes"}:
        raise ValueError("Provide the complete current identity and deletion snapshot.")
    when = datetime.fromisoformat(obj["captured_at"])
    if when.tzinfo is None or not timedelta(0) <= datetime.now(timezone.utc) - when <= timedelta(minutes=30):
        raise ValueError("Use a current UTC snapshot captured within thirty minutes.")
    def uuids(key):
        values = obj[key]
        if not isinstance(values, list):
            raise ValueError("Snapshot lists must be arrays.")
        normalized = {UUID(x) for x in values}
        if len(normalized) != len(values):
            raise ValueError("Snapshot contains duplicate account IDs.")
        return normalized
    values = obj["tombstone_hashes"]
    if not isinstance(values, list) or any(not isinstance(x, str) or not re.fullmatch("[0-9a-f]{64}", x) for x in values):
        raise ValueError("Invalid deletion digest snapshot.")
    return uuids("active_user_ids"), uuids("pending_user_ids"), set(values)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    args = parser.parse_args()
    if (os.getenv("PGHOST") not in {"127.0.0.1", "localhost", "::1"}
            or not re.fullmatch(r"income_restore_[a-zA-Z0-9_]+_test", os.getenv("PGDATABASE", ""))
            or any(os.getenv(key) for key in ("PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE"))):
        raise SystemExit("Only an explicitly named disposable local restore is permitted.")
    active, pending, tombstones = checked_snapshot(args.snapshot)
    with psycopg.connect() as conn:
        conn.read_only = True
        if not conn.execute("SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user").fetchone()[0]:
            raise RuntimeError("Reconciliation requires the trusted local operator; restricted visibility could hide stale accounts.")
        referenced = {row[0] for row in conn.execute("""
            SELECT owner_id FROM income_optimizer.households
            UNION SELECT user_id FROM income_optimizer.household_members
            UNION SELECT user_id FROM income_optimizer.preview_acknowledgments
            UNION SELECT user_id FROM income_optimizer.benefits_household_setup
            UNION SELECT user_id FROM income_optimizer.account_deletion_requests
        """)}
        restored_markers = {row[0] for row in conn.execute(
            "SELECT encode(account_hash,'hex') FROM income_optimizer.account_deletion_tombstones")}
        restored_pending = {row[0] for row in conn.execute(
            "SELECT user_id FROM income_optimizer.account_deletion_requests")}
    stale = {u for u in referenced if u is None or u not in active or u in pending
             or hashlib.sha256(str(u).encode()).hexdigest() in (tombstones | restored_markers)}
    # Current pending identifiers must also be represented in the restored queue
    # before an administrator can consider recovery; do not silently unlock.
    pending_mismatch = pending ^ restored_pending
    missing_markers = tombstones - restored_markers
    if stale or pending_mismatch or missing_markers:
        print(f"BLOCKED: {len(stale)} stale/blocked account(s), "
              f"{len(pending_mismatch)} mismatched pending request(s), "
              f"{len(missing_markers)} missing deletion marker(s). "
              "Keep the restored database offline.")
        return 1
    print("PASS: restored account references match the current snapshot. "
          "Still verify permissions, Auth, application and operator approval before promotion.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
