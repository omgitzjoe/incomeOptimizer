"""Deletion controls against a disposable cloud-style PostgreSQL database.

No live Auth, Storage, Supabase project or data are contacted. Stub Auth/Storage
rows exercise the operator preconditions only. Real Auth admin and Storage
deletion must still be verified in an isolated hosted staging environment.
"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import os
from pathlib import Path
from threading import Event
import unittest
from unittest.mock import patch
from uuid import UUID

import psycopg

from expo_api import create_api, create_owner_preview, DELETION_CONFIRMATION

Q = "/dashboard?start=2026-05-01&end=2026-05-31"
D = "/account/deletion"
C = {"confirmation": DELETION_CONFIRMATION}
ACCOUNTS = {"delete-a": UUID(int=87421), "delete-b": UUID(int=87422), "delete-c": UUID(int=87423)}
ENV = {"INCOME_EXPO_CLOUD": "1", "INCOME_EXPO_DEMO": "",
       "SUPABASE_URL": "https://test.supabase.co", "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_dummy",
       "INCOME_DATABASE_URL": "user=income_cloud", "INCOME_DATABASE_CA": "test.pem",
       "INCOME_APP_HOST": "ledger.test", "INCOME_ACCOUNT_DELETION": "1",
       "INCOME_PREVIEW_CONSENT": ""}


@unittest.skipUnless(os.getenv("PGDATABASE", "").endswith("_cloud_test"),
                     "requires disposable cloud test database")
class AccountDeletion(unittest.TestCase):
    def setUp(self):
        self.connect = psycopg.connect

        def local_connection(_dsn, **options):
            self.assertEqual(options.pop("sslmode"), "verify-full")
            options.pop("sslrootcert")
            options.pop("gssencmode")
            conn = self.connect(**options)
            conn.execute("SET ROLE income_cloud")
            return conn

        for p in (patch.dict(os.environ, ENV), patch("expo_api.verify_user",
                       side_effect=lambda _url, _key, header: ACCOUNTS.get(header.removeprefix("Bearer "))),
                  patch("expo_api.psycopg.connect", side_effect=local_connection)):
            p.start()
            self.addCleanup(p.stop)
        self.app = create_api()

    def call(self, user, path, data=None, *, app=None, headers=None):
        request_headers = {"Authorization": "Bearer " + user} if user else {}
        request_headers.update(headers or {})
        return (app or self.app).test_client().open("/api/v1" + path, base_url="https://ledger.test",
             method="GET" if data is None else "POST", json=data, headers=request_headers)

    def create_records(self, user):
        self.assertEqual(self.call(user, "/account", {}).status_code, 200)
        dashboard = self.call(user, Q).json
        hid, pid = dashboard["selected"]["id"], dashboard["rows"][0]["person_id"]
        path = f"/households/{hid}"
        self.assertEqual(self.call(user, path+"/income-sources", {"category": "gig", "name":"Fixture"}).status_code,201)
        self.assertEqual(self.call(user, path+"/expense-tags", {"category": "work", "name":"Fixture"}).status_code,201)
        self.assertEqual(self.call(user, path+"/records/income",
            {"person": str(pid), "date":"2026-05-10", "category":"gig", "note":"Fixture","amount":"12.50"},
            headers={"Idempotency-Key":"account-deletion-fixture"}).status_code,201)
        self.assertEqual(self.call(user, path+"/records/expense",
            {"person":str(pid), "date":"2026-05-10", "category":"work", "tag":"Fixture", "note":"Fixture", "amount":"4.00"}).status_code,201)
        self.assertEqual(self.call(user, path+"/records/mileage",
            {"person":str(pid), "date":"2026-05-10", "work_miles":"10", "total_miles":"20"}).status_code,201)
        with closing(self.connect()) as conn, conn.transaction():
            conn.execute("INSERT INTO income_optimizer.preview_acknowledgments(user_id,version) VALUES (%s, 'fixture')",
                         (ACCOUNTS[user],))
            conn.execute("INSERT INTO income_optimizer.benefits_household_setup(user_id,household_size,state) VALUES (%s, 2, 'ID')",
                         (ACCOUNTS[user],))
            conn.execute("INSERT INTO income_optimizer.entry_reminders(person_id,label,kind,matching_note,cadence,first_due,record_category) "
                         "VALUES (%s,'Fixture','income','Fixture','weekly','2026-05-10','gig')", (pid,))
            conn.execute("INSERT INTO income_optimizer.reminder_sunday_checks(household_id,checked_for,missing_count) "
                         "VALUES (%s,'2026-05-10',1)", (hid,))
        return hid, pid

    def snapshot(self, conn, hid, pid, uid):
        """Include full fixture rows, not just financial sums."""
        fields = {
            "households": ("id",hid), "people": ("household_id",hid),
            "income_entries": ("person_id",pid), "expense_entries": ("person_id",pid),
            "mileage_weeks": ("person_id",pid), "entry_reminders": ("person_id",pid),
            "income_sources": ("household_id",hid), "expense_tags": ("household_id",hid),
            "reminder_sunday_checks": ("household_id",hid), "record_request_receipts": ("household_id",hid),
            "preview_acknowledgments": ("user_id",uid), "benefits_household_setup": ("user_id",uid),
        }
        return {t:conn.execute(f"SELECT to_jsonb(x) FROM income_optimizer.{t} x WHERE {col}=%s ORDER BY to_jsonb(x)",
                               (value,)).fetchall()
                for t,(col,value) in fields.items()}

    def test01_safe_queue_and_operator_fulfillment(self):
        first, second = "delete-a", "delete-b"
        a, b = ACCOUNTS[first], ACCOUNTS[second]
        a_h, a_p = self.create_records(first)
        b_h, b_p = self.create_records(second)
        with closing(self.connect()) as admin, admin.transaction():
            admin.execute("INSERT INTO income_optimizer.household_members VALUES (%s,%s),(%s,%s)", (a_h,b,b_h,a))
            before_a = self.snapshot(admin,a_h,a_p,a)
            before_b = self.snapshot(admin,b_h,b_p,b)

        self.assertEqual(self.call(None,D).status_code,401)
        self.assertEqual(self.call(first,D).json,{"enabled":True,"status":"none","requested_at":None})
        for payload in ({}, {"confirmation":"delete my account"}, {"confirmation":"DELETE MY ACCOUNT", "user_id":str(b)}):
            self.assertEqual(self.call(first,D,payload).status_code,400)
        self.assertEqual(self.call(first,D,C,headers={"Origin":"https://evil.test"}).status_code,403)
        self.assertEqual(self.call(second,D).json["status"],"none")

        # A real in-flight ledger transaction locks the account; the new API
        # cannot queue deletion until it finishes. Old builds use the RLS lock.
        started = Event()
        with ThreadPoolExecutor(max_workers=1) as pool:
            with closing(self.connect()) as runtime, runtime.transaction():
                runtime.execute("SET LOCAL ROLE income_cloud")
                runtime.execute("SELECT set_config('income.user_id',%s,true)", (str(a),))
                self.assertEqual(runtime.execute("SELECT count(*) FROM income_optimizer.households").fetchone()[0],1)
                def submit():
                    started.set()
                    return self.call(first,D,C)
                future=pool.submit(submit)
                self.assertTrue(started.wait(2))
                # Pending operation cannot pass the existing account lock.
                with self.assertRaises(TimeoutError):
                    future.result(timeout=0.25)
            res=future.result(timeout=5)
        self.assertEqual(res.status_code,202)
        self.assertEqual(res.json["status"],"pending")
        self.assertTrue(res.json["requested_at"].endswith("+00:00"))
        self.assertEqual(self.call(first,D).json,res.json)
        self.assertEqual(self.call(first,D,C).status_code,200)
        self.assertEqual(self.call(first,D,C).json,res.json)
        self.assertEqual(self.call(second,D).json["status"],"none")
        for path,data in ((Q,None),("/account",{}),("/preview-notice",None),
                          ("/benefits/household",None),
                          (f"/households/{a_h}/records/income",{"person":str(a_p)})):
            result=self.call(first,path,data)
            self.assertEqual(result.status_code,423)
            self.assertEqual(result.json["code"],"ACCOUNT_DELETION_PENDING")
        self.assertEqual(self.call(second,Q).json["gross"],"12.50")

        # The earlier runtime without the feature flag still obeys RLS and
        # cannot expose data or reinitialize the old wallet account.
        with patch.dict(os.environ,{"INCOME_ACCOUNT_DELETION":""}):
            old=create_api()
        self.assertEqual(self.call(first,D,app=old).json,{"enabled":False,"status":"none","requested_at":None})
        self.assertEqual(self.call(first,D,C,app=old).status_code,404)
        self.assertNotEqual(self.call(first,"/account",{},app=old).status_code,200)
        for user, visible in ((first,0),(second,1)):
            with closing(self.connect()) as runtime, runtime.transaction():
                runtime.execute("SET LOCAL ROLE income_cloud")
                runtime.execute("SELECT set_config('income.user_id',%s,true)",(str(ACCOUNTS[user]),))
                for table in ("households","people","income_entries","expense_entries","mileage_weeks",
                              "entry_reminders","income_sources","expense_tags","reminder_sunday_checks",
                              "preview_acknowledgments","benefits_household_setup","record_request_receipts"):
                    self.assertEqual(runtime.execute(f"SELECT count(*) FROM income_optimizer.{table}").fetchone()[0],visible,table)
                self.assertEqual(runtime.execute("SELECT count(*) FROM income_optimizer.account_deletion_requests").fetchone()[0],1-visible)
                with self.assertRaises(psycopg.errors.InsufficientPrivilege), runtime.transaction():
                    runtime.execute("SELECT income_optimizer.fulfill_account_deletion(%s)",(a,))
                with self.assertRaises(psycopg.errors.InsufficientPrivilege), runtime.transaction():
                    runtime.execute("DELETE FROM income_optimizer.account_deletion_requests")
                if user == first:
                    with self.assertRaises(psycopg.errors.InsufficientPrivilege), runtime.transaction():
                        runtime.execute("INSERT INTO income_optimizer.households(name) VALUES ('resurrect')")
                else:
                    with self.assertRaises(psycopg.errors.InsufficientPrivilege), runtime.transaction():
                        runtime.execute("INSERT INTO income_optimizer.account_deletion_requests(user_id) VALUES (%s)",(a,))

        with closing(self.connect(autocommit=True)) as admin:
            # The migration itself and reapplication delete nothing.
            admin.execute(Path("db/account_deletion_requests.sql").read_text())
            self.assertEqual(self.snapshot(admin,a_h,a_p,a),before_a)
            self.assertEqual(self.snapshot(admin,b_h,b_p,b),before_b)
            self.assertEqual(admin.execute("SELECT count(*) FROM income_optimizer.account_deletion_requests WHERE user_id=%s",(a,)).fetchone()[0],1)
            # Operator must not remove without a request or while auth exists.
            with self.assertRaises(psycopg.errors.RaiseException):
                admin.execute("SELECT income_optimizer.fulfill_account_deletion(%s)",(b,))
            with self.assertRaises(psycopg.errors.RaiseException):
                admin.execute("SELECT income_optimizer.fulfill_account_deletion(%s)",(a,))
            # Fictional auth and object metadata stubs, in the disposable
            # database only. Never remove actual Auth or Storage through SQL.
            admin.execute("CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY); "
                          "CREATE TABLE auth.sessions(user_id uuid); CREATE SCHEMA storage; "
                          "CREATE TABLE storage.objects(bucket_id text, owner_id text, name text); "
                          "CREATE SCHEMA income_benefits_private; "
                          "CREATE TABLE income_benefits_private.document_owners(user_id uuid PRIMARY KEY)")
            admin.execute("INSERT INTO auth.users VALUES (%s),(%s)",(a,b))
            with self.assertRaises(psycopg.errors.RaiseException):
                admin.execute("SELECT income_optimizer.fulfill_account_deletion(%s)",(a,))
            admin.execute("DELETE FROM auth.users WHERE id=%s",(a,))
            admin.execute("INSERT INTO auth.sessions VALUES (%s)",(a,))
            with self.assertRaises(psycopg.errors.RaiseException):
                admin.execute("SELECT income_optimizer.fulfill_account_deletion(%s)",(a,))
            admin.execute("DELETE FROM auth.sessions WHERE user_id=%s",(a,))
            admin.execute("INSERT INTO storage.objects VALUES ('benefits-verification-documents',%s,%s),"
                          "('benefits-verification-documents',%s,%s)",(str(a),f"{a}/fixture",str(b),f"{b}/fixture"))
            with self.assertRaises(psycopg.errors.RaiseException):
                admin.execute("SELECT income_optimizer.fulfill_account_deletion(%s)",(a,))
            admin.execute("DELETE FROM storage.objects WHERE owner_id=%s",(str(a),))
            admin.execute("INSERT INTO income_benefits_private.document_owners VALUES (%s),(%s)",(a,b))
            with self.assertRaises(psycopg.errors.RaiseException):
                admin.execute("SELECT income_optimizer.fulfill_account_deletion(%s)",(a,))
            admin.execute("DELETE FROM income_benefits_private.document_owners WHERE user_id=%s",(a,))
            self.assertEqual(self.snapshot(admin,a_h,a_p,a),before_a)
            self.assertEqual(self.snapshot(admin,b_h,b_p,b),before_b)
            self.assertTrue(admin.execute("SELECT income_optimizer.fulfill_account_deletion(%s)",(a,)).fetchone()[0])
            self.assertTrue(admin.execute("SELECT income_optimizer.fulfill_account_deletion(%s)",(a,)).fetchone()[0])
            self.assertFalse(any(self.snapshot(admin,a_h,a_p,a).values()))
            self.assertEqual(self.snapshot(admin,b_h,b_p,b),before_b)
            self.assertEqual(admin.execute("SELECT count(*) FROM income_optimizer.household_members WHERE user_id=%s OR household_id=%s",(a,a_h)).fetchone()[0],0)
            self.assertEqual(admin.execute("SELECT count(*) FROM auth.users WHERE id=%s",(b,)).fetchone()[0],1)
            self.assertEqual(admin.execute("SELECT count(*) FROM storage.objects WHERE owner_id=%s",(str(b),)).fetchone()[0],1)
            self.assertEqual(admin.execute("SELECT count(*) FROM income_benefits_private.document_owners WHERE user_id=%s",(b,)).fetchone()[0],1)
            self.assertEqual(admin.execute("SELECT count(*) FROM income_optimizer.account_deletion_requests WHERE user_id=%s",(a,)).fetchone()[0],0)
            self.assertEqual(admin.execute("SELECT count(*) FROM income_optimizer.account_deletion_tombstones "
                "WHERE account_hash=sha256(convert_to(%s,'UTF8'))",(str(a),)).fetchone()[0],1)
        # Simulate a delayed token that passed provider verification just
        # before identity removal. No ledger is recreated even on an old app.
        self.assertEqual(self.call(first,D).json,{"enabled":True,"status":"completed","requested_at":None})
        self.assertEqual(self.call(first,D,C).json["status"],"completed")
        self.assertEqual(self.call(first,"/account",{}).status_code,423)
        self.assertNotEqual(self.call(first,"/account",{},app=old).status_code,200)
        self.assertEqual(self.call(second,Q).json["gross"],"12.50")

    def test02_owner_preview_request_access_before_terms_acceptance(self):
        with patch.dict(os.environ,{"INCOME_PREVIEW_OWNER_ID":str(ACCOUNTS["delete-c"]),
                                    "INCOME_PREVIEW_CONSENT":"1"}):
            preview = create_owner_preview()
        self.assertEqual(self.call("delete-b",D,app=preview).status_code,403)
        self.assertEqual(self.call("delete-c",D,app=preview).json["status"],"none")
        # No household initialization or acceptance needed to request deletion.
        self.assertEqual(self.call("delete-c",D,C,app=preview).status_code,202)
        self.assertEqual(self.call("delete-c","/preview-notice",app=preview).status_code,423)
