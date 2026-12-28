"""Cloud operation receipts remain scoped to the authenticated private ledger."""
from contextlib import closing
import os
from pathlib import Path
import unittest
from unittest.mock import patch
from uuid import UUID

import psycopg
from expo_api import create_api


@unittest.skipUnless(os.getenv("PGDATABASE", "").endswith("_cloud_test"),
                     "requires disposable cloud test database")
class ReceiptIsolation(unittest.TestCase):
    def test_cloud_receipts_cannot_be_read_claimed_or_replayed_by_another_account(self):
        accounts = {"first": UUID(int=9981), "second": UUID(int=9982)}
        env = {"INCOME_EXPO_CLOUD": "1", "INCOME_EXPO_DEMO": "",
               "SUPABASE_URL": "https://test.supabase.co", "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_dummy",
               "INCOME_DATABASE_URL": "user=income_cloud", "INCOME_DATABASE_CA": "test.pem", "INCOME_APP_HOST": "ledger.test"}
        connect = psycopg.connect

        def local_connection(_dsn, **options):
            self.assertEqual(options.pop("sslmode"), "verify-full")
            options.pop("sslrootcert")
            options.pop("gssencmode")
            conn = connect(**options)
            conn.execute("SET ROLE income_cloud")
            return conn

        with patch.dict(os.environ, env), patch("expo_api.verify_user",
                side_effect=lambda _url, _key, header: accounts.get(header.removeprefix("Bearer "))), patch(
                "expo_api.psycopg.connect", side_effect=local_connection):
            client = create_api().test_client()

            def call(user, path, payload=None, key=None):
                headers = {"Authorization": "Bearer " + user}
                if key is not None:
                    headers["Idempotency-Key"] = key
                return client.open("/api/v1" + path, base_url="https://ledger.test",
                                   method="GET" if payload is None else "POST", json=payload, headers=headers)

            query = "/dashboard?start=2026-05-01&end=2026-05-31"
            identities = {}
            payloads = {}
            for user in accounts:
                self.assertEqual(call(user, "/account", {}).status_code, 200)
                dash = call(user, query).json
                hid, pid = dash["selected"]["id"], dash["rows"][0]["person_id"]
                identities[user] = hid
                payloads[user] = {"person": str(pid), "date": "2026-05-10", "category": "gig",
                                  "note": "Fixture", "amount": "12.50"}
                self.assertEqual(call(user, f"/households/{hid}/income-sources",
                                     {"category":"gig","name":"Fixture"}).status_code,201)

            hid = identities["first"]
            first_path = f"/households/{hid}/records/income"
            key = "same-operation-id"
            self.assertEqual(call("first", first_path, payloads["first"], key).status_code, 201)
            self.assertEqual(call("second", first_path, payloads["first"], key).status_code, 400)
            second_path = f"/households/{identities['second']}/records/income"
            self.assertEqual(call("second", second_path, payloads["second"], key).status_code, 201)
            self.assertEqual(call("first", first_path, payloads["first"], key).status_code, 201)
            self.assertEqual(call("first", query).json["gross"], "12.50")
            self.assertEqual(call("second", query).json["gross"], "12.50")

        # Reapplying the additive migrations must retain both records and
        # their receipts, and must not weaken the ownership barrier.
        with closing(connect(autocommit=True)) as conn:
            def snapshot():
                return [conn.execute(f"SELECT * FROM income_optimizer.{table} ORDER BY {order}").fetchall()
                        for table, order in (("income_entries","id"),("expense_entries","id"),
                         ("mileage_weeks","person_id,week_ending"),("record_request_receipts","household_id,operation_key"))]
            original=snapshot()
            for migration in ("private_household_ownership", "record_request_receipts"):
                conn.execute(Path("db", migration+".sql").read_text())
            self.assertEqual(snapshot(),original)

        with closing(connect()) as conn, conn.transaction():
            conn.execute("SET LOCAL ROLE income_cloud")
            conn.execute("SELECT set_config('income.user_id',%s,true)", (str(accounts["second"]),))
            table = "income_optimizer.record_request_receipts"
            self.assertEqual(conn.execute(f"SELECT count(*) FROM {table} WHERE household_id=%s", (hid,)).fetchone()[0],0)
            self.assertEqual(conn.execute(f"SELECT count(*) FROM {table} WHERE household_id=%s",
                                          (identities["second"],)).fetchone()[0],1)
            with self.assertRaises(psycopg.errors.InsufficientPrivilege), conn.transaction():
                conn.execute(f"INSERT INTO {table}(household_id,operation_key,operation_hash) VALUES (%s,'foreign-key',%s)",
                             (hid,"0"*64))
            with self.assertRaises(psycopg.errors.InsufficientPrivilege), conn.transaction():
                conn.execute(f"DELETE FROM {table} WHERE household_id=%s", (hid,))
