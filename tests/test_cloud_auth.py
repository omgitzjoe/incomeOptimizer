"""Exercise API authorization against a disposable PostgreSQL database."""

from contextlib import closing
from io import BytesIO
import os
import unittest
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from uuid import UUID

import psycopg

from cloud_auth import AuthUnavailable, verify_user
from expo_api import create_api, create_owner_preview


USERS = {"alice": UUID(int=1), "bob": UUID(int=2)}
CLOUD_ENV = {
    "INCOME_EXPO_CLOUD": "1",
    "INCOME_EXPO_DEMO": "",
    "SUPABASE_URL": "https://test.supabase.co",
    "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_dummy",
    "INCOME_DATABASE_URL": "user=income_cloud",
    "INCOME_DATABASE_CA": "test.pem",
    "INCOME_APP_HOST": "ledger.test",
}


class TokenVerification(unittest.TestCase):
    @patch("cloud_auth.build_opener")
    def test_provider_identity_and_errors(self, opener):
        def verify(header):
            return verify_user(CLOUD_ENV["SUPABASE_URL"], CLOUD_ENV["SUPABASE_PUBLISHABLE_KEY"], header)

        self.assertIsNone(verify("no token"))
        opener.assert_not_called()
        remote = opener.return_value.open
        remote.return_value = BytesIO(b'{"id":"00000000-0000-0000-0000-000000000001"}')
        self.assertEqual(verify("Bearer signed.test.token"), USERS["alice"])
        self.assertEqual(remote.call_args.args[0].headers["Authorization"], "Bearer signed.test.token")
        remote.return_value = BytesIO(b'{"id":"00000000-0000-0000-0000-000000000001","is_anonymous":true}')
        self.assertIsNone(verify("Bearer signed.test.token"))
        for status in (401, 503):
            remote.side_effect = HTTPError("https://test.supabase.co", status, "", {}, None)
            if status == 401:
                self.assertIsNone(verify("Bearer signed.test.token"))
            else:
                with self.assertRaises(AuthUnavailable):
                    verify("Bearer signed.test.token")

    @patch("cloud_auth.build_opener")
    def test_public_email_verification_required(self, opener):
        import json
        remote = opener.return_value.open
        base = {"id": str(USERS["alice"]), "email":"fixture@example.test","email_confirmed_at":"2026-12-29T00:00:00Z"}
        for change, expected in (({}, USERS["alice"]), ({"email_confirmed_at":None},None),
                                 ({"email":None},None),({"is_anonymous":True},None)):
            remote.return_value = BytesIO(json.dumps(base | change).encode())
            self.assertEqual(verify_user(CLOUD_ENV["SUPABASE_URL"],CLOUD_ENV["SUPABASE_PUBLISHABLE_KEY"],
                "Bearer signed.test.token",require_verified_email=True),expected)

    @patch("cloud_auth.build_opener")
    def test_invalid_auth_headers_are_rejected_before_provider_call(self, opener):
        for header in ("", "Basic a.b.c", "Bearer", "Bearer a.b", "Bearer a.b.c.d",
                       "Bearer a.b.é", "Bearer a.b. c", "Bearer a.b.c\n", "Bearer "+"a"*4097):
            with self.subTest(header=header[:30]):
                self.assertIsNone(verify_user(CLOUD_ENV["SUPABASE_URL"], CLOUD_ENV["SUPABASE_PUBLISHABLE_KEY"], header))
        opener.assert_not_called()

    @patch("cloud_auth.build_opener")
    def test_unavailable_and_malformed_provider_responses_fail_closed(self, opener):
        remote=opener.return_value.open
        def invoke():
            return verify_user(CLOUD_ENV["SUPABASE_URL"], CLOUD_ENV["SUPABASE_PUBLISHABLE_KEY"], "Bearer signed.test.token")
        for payload in (b'{', b'null', b'[]', b'{}', b'{"id":"not-a-uuid"}', b'{"id":123}', b'{"id":null}'):
            with self.subTest(payload=payload):
                remote.return_value=BytesIO(payload)
                with self.assertRaises(AuthUnavailable):
                    invoke()
        for error in (TimeoutError("provider delay"), URLError("provider connection lost"),
                      HTTPError("https://test.supabase.co",429,"",{},None),
                      HTTPError("https://test.supabase.co",302,"",{},None)):
            with self.subTest(error=type(error).__name__):
                remote.side_effect=error
                with self.assertRaises(AuthUnavailable):
                    invoke()



@unittest.skipUnless(os.getenv("PGDATABASE", "").endswith("_cloud_test"), "requires disposable *_cloud_test database")
class HouseholdIsolation(unittest.TestCase):
    def test_account_and_ledger_isolation(self):
        connect = psycopg.connect

        def local_connection(_dsn, **options):
            # CI uses local PostgreSQL. Production must still require verified TLS.
            self.assertEqual(options.pop("sslmode"), "verify-full")
            self.assertEqual(options.pop("sslrootcert"), "test.pem")
            self.assertEqual(options.pop("gssencmode"), "disable")
            conn = connect(**options)
            conn.execute("SET ROLE income_cloud")
            return conn

        with patch.dict(os.environ, CLOUD_ENV), patch(
            "expo_api.verify_user", side_effect=lambda _url, _key, header: USERS.get(header.removeprefix("Bearer "))
        ), patch("expo_api.psycopg.connect", side_effect=local_connection):
            client = create_api().test_client()

            def call(path, user="", payload=None, **headers):
                return client.open(
                    "/api/v1" + path, base_url="https://ledger.test", json=payload,
                    method="GET" if payload is None else "POST",
                    headers={"Authorization": "Bearer " + user, **headers},
                )

            def dashboard(user, household=None):
                query = "&household=" + str(household) if household is not None else ""
                return call("/dashboard?start=2026-01-01&end=2026-12-31" + query, user)

            self.assertEqual(dashboard("").status_code, 401)
            self.assertEqual(dashboard("revoked").status_code, 401)
            self.assertEqual(call("/account", "alice", {}, Origin="https://outside.test").status_code, 403)
            for user in USERS:
                for _ in range(2):
                    self.assertEqual(call("/account", user, {}).status_code, 200)
            alice = dashboard("alice").json
            bob = dashboard("bob").json
            self.assertEqual(len(alice["households"]), 1)
            self.assertEqual(len(alice["rows"]), 1)
            aid = alice["selected"]["id"]
            bid = bob["selected"]["id"]
            pid = alice["rows"][0]["person_id"]
            self.assertNotEqual(aid, bid)
            self.assertEqual(dashboard("bob", aid).status_code, 400)
            self.assertEqual(call(f"/households/{aid}/people", "bob", {"name": "Unexpected"}).status_code, 400)

            mileage_path = f"/households/{aid}/records/mileage"
            mileage = dict(person=str(pid), date="2026-05-16", work_miles="40", total_miles="80")
            self.assertEqual(call(mileage_path, "alice", mileage).status_code, 201)
            self.assertEqual(call(mileage_path, "alice", mileage | {"date": "2026-05-17"}).status_code, 409)
            self.assertEqual(call(mileage_path + "/remove", "bob", mileage | {"confirm": "yes"}).status_code, 400)
            # Older clients authenticated as the owner must not delete a rolled-up total.
            with closing(connect()) as stale, stale.transaction():
                stale.execute("SET LOCAL ROLE income_cloud")
                stale.execute("SELECT set_config('income.user_id', %s, true)", (str(USERS["alice"]),))
                with self.assertRaises(psycopg.errors.CheckViolation), stale.transaction():
                    stale.execute("DELETE FROM income_optimizer.mileage_weeks WHERE person_id=%s", (pid,))
            self.assertEqual(call(mileage_path + "/update", "alice",
                                  mileage | {"original_date": mileage["date"], "work_miles": "42"}).status_code, 200)
            self.assertEqual(dashboard("alice").json["mileage"][0]["work_miles"], "42.00")

            income = dict(person=str(pid), date="2026-05-10", category="gig", amount="50.00", note="Isolated payment")
            self.assertEqual(call(f"/households/{aid}/records/income", "alice", income).status_code, 400)
            self.assertEqual(call(f"/households/{aid}/income-sources", "alice", {"category":"gig","name":"Isolated payment"}).status_code, 201)
            self.assertEqual(call(f"/households/{aid}/records/income", "alice", income).status_code, 201)
            # An older deployed client or direct restricted-role write must not bypass the list.
            with closing(connect()) as runtime, runtime.transaction():
                runtime.execute("SET LOCAL ROLE income_cloud")
                runtime.execute("SELECT set_config('income.user_id', %s, true)", (str(USERS["alice"]),))
                with self.assertRaises(psycopg.errors.CheckViolation), runtime.transaction():
                    runtime.execute("""
                        INSERT INTO income_optimizer.income_entries(person_id, received_on, kind, amount, source)
                        VALUES (%s,'2026-05-10','gig',1,'Unregistered fixture')
                    """, (pid,))
                with self.assertRaises(psycopg.errors.CheckViolation), runtime.transaction():
                    runtime.execute("""
                        UPDATE income_optimizer.income_entries SET source='Unregistered fixture'
                        WHERE person_id=%s
                    """, (pid,))
            self.assertEqual(call(f"/households/{bid}/records/income", "bob", income).status_code, 400)
            entry = dashboard("alice").json["income"][0]["id"]
            response = call(f"/households/{bid}/records/income/remove", "bob", {"entry": str(entry), "confirm": "yes"})
            self.assertEqual(response.status_code, 400)
            self.assertEqual(dashboard("alice").json["gross"], "50.00")
            self.assertEqual(dashboard("bob").json["income"], [])
            sheet = f"/households/{aid}/weekly-sheet?year=2026"
            self.assertEqual(next(row["gross"] for row in call(sheet, "alice").json["weeks"] if row["week"] == "2026-05-04"), "50.00")
            self.assertEqual(call(sheet, "bob").status_code, 400)
            self.assertEqual(call(sheet + "&week=2026-05-04", "bob").status_code, 400)
            self.assertEqual(call(sheet, "").status_code, 401)
            statement = f"/households/{aid}/history/2026-05/summary?end=2026-05-31"
            self.assertEqual(call(statement, "alice").json["gross"], "50.00")
            self.assertEqual(call(statement, "bob").status_code, 400)
            self.assertEqual(call(statement, "").status_code, 401)

            edit = income | {"entry": str(entry), "amount": "55.00"}
            self.assertEqual(call(f"/households/{aid}/records/income/update", "bob", edit).status_code, 400)
            self.assertEqual(call(f"/households/{aid}/records/income/update", "alice", edit).status_code, 200)
            self.assertEqual(dashboard("alice").json["gross"], "55.00")
            reminder = dict(person=str(pid), label="Private fixture", kind="income", cadence="weekly",
                            matching_note="Isolated payment", record_category="gig")
            self.assertEqual(call(f"/households/{aid}/reminders", "alice", reminder).status_code, 201)
            item = call(f"/households/{aid}/reminders", "alice").json["reminders"][0]
            self.assertEqual(item["record_category"], "gig")
            self.assertTrue(item["rolling"])
            self.assertEqual(call(f"/households/{aid}/reminders", "bob").status_code, 400)
            self.assertEqual(call(f"/households/{bid}/reminders", "bob", reminder).status_code, 400)
            self.assertEqual(call(f"/households/{aid}/reminders/{item['id']}/remove", "bob",
                                  {"confirm":"yes"}).status_code, 400)


            recent = f"/households/{aid}/recent-source-weeks?kind=income&as_of=2026-05-10"
            self.assertEqual(call(recent, "alice").status_code, 200)
            self.assertEqual(call(recent, "bob").status_code, 400)
            self.assertEqual(call(recent, "").status_code, 401)
            detail = recent + "&week=2026-05-04&category=gig&source=isolated+payment"
            self.assertEqual(call(detail, "bob").status_code, 400)

            source_path = f"/households/{aid}/income-sources"
            source = {"category": "paycheck", "name": "Private employer fixture"}
            self.assertEqual(call(source_path, "alice", source).status_code, 201)
            self.assertEqual(call(source_path + "?category=paycheck", "alice").json["sources"], [source["name"]])
            self.assertEqual(call(source_path + "?category=paycheck", "bob").status_code, 400)

            self.assertEqual(alice["self_person_id"], pid)
            primary = f"/households/{aid}/people/{pid}"
            self.assertEqual(call(primary + "/archive", "alice", {"confirm":"yes"}).status_code, 400)
            self.assertEqual(call(primary + "/rename", "bob", {"name":"Not allowed"}).status_code, 400)
            self.assertEqual(call(primary + "/rename", "alice", {"name":"Alice name"}).status_code, 200)
            self.assertEqual(dashboard("alice").json["income"][0]["person"], "Alice name")
            member = call(f"/households/{aid}/people", "alice", {"name":"Test member"}).json["id"]
            member_path = f"/households/{aid}/people/{member}"
            self.assertEqual(call(member_path + "/rename", "alice", {"name":"Renamed member"}).status_code, 200)
            self.assertEqual(call(f"/households/{aid}/income-sources", "alice", {"category":"gig","name":"Member record"}).status_code, 201)
            self.assertEqual(call(f"/households/{aid}/records/income", "alice",
                                  income | {"person":str(member), "note":"Member record"}).status_code, 201)
            archive = member_path + "/archive"
            self.assertEqual(call(archive, "bob", {"confirm":"yes"}).status_code, 400)
            self.assertEqual(call(archive, "alice", {"confirm":"yes"}).status_code, 200)
            self.assertEqual([i["id"] for i in dashboard("alice").json["income"]], [entry])
            self.assertEqual(dashboard("alice").json["archived_people"], [{"id":member,"name":"Renamed member"}])
            self.assertEqual(call(member_path + "/restore", "alice", {}).status_code, 200)
            self.assertTrue(any(i["note"] == "Member record" for i in dashboard("alice").json["income"]))

            tags_path = f"/households/{aid}/expense-tags"
            tag = {"category": "vehicle", "name": "Private expense tag fixture"}
            self.assertEqual(call(tags_path, "alice", tag).status_code, 201)
            self.assertEqual(call(tags_path + "?category=vehicle", "alice").json["sources"], [tag["name"]])
            self.assertEqual(call(tags_path + "?category=vehicle", "bob").status_code, 400)
            self.assertEqual(call(tags_path, "bob", tag).status_code, 400)
            expense_path = f"/households/{aid}/records/expense"
            expense = dict(person=str(pid),date="2026-05-12",category="vehicle",amount="10.00",tag=tag["name"],note="Receipt detail")
            self.assertEqual(call(expense_path,"alice",expense|{"tag":""}).status_code,400)
            self.assertEqual(call(expense_path,"alice",expense|{"tag":"Not registered"}).status_code,400)
            self.assertEqual(call(expense_path,"alice",expense|{"category":"work"}).status_code,400)
            self.assertEqual(call(expense_path,"bob",expense).status_code,400)
            self.assertEqual(call(expense_path,"alice",expense|{"tag":tag["name"].upper()}).status_code,201)
            expense_id = dashboard("alice").json["expenses"][0]["id"]
            self.assertEqual(dashboard("alice").json["expenses"][0]["tag"],tag["name"])
            self.assertEqual(call(expense_path+"/update","alice",expense|{"entry":str(expense_id),"tag":""}).status_code,400)
            rule=dict(person=str(pid),kind="expense",record_category="vehicle",matching_note="Unknown",label="Fixture expense",cadence="monthly")
            self.assertEqual(call(f"/households/{aid}/reminders","alice",rule).status_code,400)
            self.assertEqual(call(f"/households/{aid}/reminders","alice",rule|{"matching_note":tag["name"]}).status_code,201)
            # Earlier deployed versions do not run the API validation. Database triggers still enforce it.
            with closing(connect()) as runtime, runtime.transaction():
                runtime.execute("SET LOCAL ROLE income_cloud")
                runtime.execute("SELECT set_config('income.user_id', %s, true)", (str(USERS["alice"]),))
                for source in (None, "Not registered"):
                    with self.assertRaises(psycopg.errors.CheckViolation), runtime.transaction():
                        runtime.execute("""
                            INSERT INTO income_optimizer.expense_entries(person_id,paid_on,kind,amount,description,tag)
                            VALUES (%s,'2026-05-12','vehicle',1,'Private note',%s)
                        """,(pid,source))
                    with self.assertRaises(psycopg.errors.CheckViolation), runtime.transaction():
                        runtime.execute("UPDATE income_optimizer.expense_entries SET tag=%s WHERE id=%s",(source,expense_id))
                with self.assertRaises(psycopg.errors.CheckViolation), runtime.transaction():
                    runtime.execute("""
                        INSERT INTO income_optimizer.entry_reminders
                            (person_id,label,kind,matching_note,cadence,first_due,record_category)
                        VALUES (%s,'Unknown','expense','Unknown','weekly','2026-05-17','vehicle')
                    """,(pid,))


            # Even a household membership row grants no authority to change a private entry.
            with closing(connect()) as admin, admin.transaction():
                admin.execute("INSERT INTO income_optimizer.household_members VALUES (%s,%s)", (aid, USERS["bob"]))
            try:
                self.assertEqual(call(f"/households/{aid}/records/income/update", "bob", edit).status_code, 400)
                self.assertEqual(call(source_path + "?category=paycheck", "bob").status_code, 400)
                self.assertEqual(call(source_path, "bob", source).status_code, 400)
                self.assertEqual(call(archive, "bob", {"confirm":"yes"}).status_code, 400)
                self.assertEqual(call(primary + "/rename", "bob", {"name":"Still not allowed"}).status_code, 400)
                self.assertEqual(call(f"/households/{aid}/people", "bob", {"name":"Unexpected"}).status_code, 400)
                with closing(connect()) as non_owner, non_owner.transaction():
                    non_owner.execute("SET LOCAL ROLE income_cloud")
                    non_owner.execute("SELECT set_config('income.user_id', %s, true)", (str(USERS["bob"]),))
                    self.assertEqual(non_owner.execute(
                        "UPDATE income_optimizer.people SET archived=true, name='Never saved' WHERE id=%s", (pid,)
                    ).rowcount, 0)
            finally:
                with closing(connect()) as admin, admin.transaction():
                    admin.execute("DELETE FROM income_optimizer.household_members WHERE household_id=%s AND user_id=%s",
                                  (aid, USERS["bob"]))


        with closing(connect()) as conn, conn.transaction():
            conn.execute("SET LOCAL ROLE income_cloud")
            conn.execute("SELECT set_config('income.user_id', %s, true)", (str(USERS["bob"]),))
            self.assertEqual(conn.execute(
                "SELECT count(*) FROM income_optimizer.household_report(%s::bigint, '[2026-01-01,2027-01-01)'::daterange)",
                (aid,),
            ).fetchone()[0], 0)
            self.assertEqual(conn.execute(
                "DELETE FROM income_optimizer.income_entries WHERE id = %s", (entry,),
            ).rowcount, 0)
            with self.assertRaises(psycopg.errors.InsufficientPrivilege), conn.transaction():
                conn.execute("INSERT INTO income_optimizer.people(household_id, name) VALUES (%s, 'Blocked')", (aid,))


    def test_legacy_membership_never_grants_raw_ledger_or_mutation_access(self):
        """Release blocker: sharing is monthly totals only, not raw records.
        Seed a legacy membership strictly in the disposable DB to test the
        safety boundary even if an old row or future invite exists.
        """
        connect = psycopg.connect
        accounts = {"test-owner": UUID(int=8711), "test-member": UUID(int=8712)}

        def local_connection(_dsn, **options):
            self.assertEqual(options.pop("sslmode"), "verify-full")
            options.pop("sslrootcert")
            options.pop("gssencmode")
            conn = connect(**options)
            conn.execute("SET ROLE income_cloud")
            return conn

        with patch.dict(os.environ, CLOUD_ENV), patch(
            "expo_api.verify_user", side_effect=lambda _url, _key, header: accounts.get(header.removeprefix("Bearer "))
        ), patch("expo_api.psycopg.connect", side_effect=local_connection):
            client = create_api().test_client()

            def call(path, user="test-owner", payload=None):
                return client.open("/api/v1"+path, base_url="https://ledger.test", json=payload,
                                   method="GET" if payload is None else "POST",
                                   headers={"Authorization":"Bearer "+user})

            for user in accounts:
                self.assertEqual(call("/account",user,{}).status_code,200)
            query="/dashboard?start=2026-05-01&end=2026-05-31"
            owner=call(query).json
            hid, pid=owner["selected"]["id"], owner["rows"][0]["person_id"]
            root=f"/households/{hid}"
            self.assertEqual(call(root+"/income-sources",payload={"category":"gig","name":"Private source"}).status_code,201)
            self.assertEqual(call(root+"/records/income",payload={"person":str(pid),"category":"gig","note":"Private source","date":"2026-05-10","amount":"42"}).status_code,201)
            entry=call(query).json["income"][0]["id"]
            self.assertEqual(call(root+"/expense-tags",payload={"category":"work","name":"Private expense"}).status_code,201)
            self.assertEqual(call(root+"/records/expense",payload={"person":str(pid),"category":"work","tag":"Private expense","note":"Private receipt","date":"2026-05-10","amount":"12"}).status_code,201)
            expense=call(query).json["expenses"][0]["id"]
            self.assertEqual(call(root+"/records/mileage",payload={"person":str(pid),"date":"2026-05-10","work_miles":"20","total_miles":"50"}).status_code,201)
            with closing(connect()) as admin, admin.transaction():
                admin.execute("INSERT INTO income_optimizer.household_members VALUES (%s,%s)",(hid,accounts["test-member"]))
            try:
                foreign = call(query, "test-member").json
                self.assertNotIn(hid, [h["id"] for h in foreign["households"]])
                self.assertEqual(foreign["income"], [])
                self.assertEqual(foreign["expenses"], [])
                self.assertEqual(foreign["mileage"], [])
                # Verify the database boundary independent of HTTP checks.
                with closing(connect()) as conn, conn.transaction():
                    conn.execute("SET LOCAL ROLE income_cloud")
                    conn.execute("SELECT set_config('income.user_id', %s, true)",
                                 (str(accounts["test-member"]),))
                    for table, field, value in (
                        ("households", "id", hid), ("people", "household_id", hid),
                        ("income_entries", "person_id", pid),
                        ("expense_entries", "person_id", pid),
                        ("mileage_weeks", "person_id", pid),
                    ):
                        with self.subTest(table=table):
                            self.assertEqual(conn.execute(
                                f"SELECT count(*) FROM income_optimizer.{table} WHERE {field}=%s",
                                (value,)).fetchone()[0], 0)
                    self.assertEqual(conn.execute(
                        "SELECT count(*) FROM income_optimizer.household_report(%s, '[2026-05-01,2026-06-01)'::daterange)",
                        (hid,)).fetchone()[0], 0)
                    for table in ("income_entries", "expense_entries", "mileage_weeks"):
                        self.assertEqual(conn.execute(
                            f"DELETE FROM income_optimizer.{table} WHERE person_id=%s", (pid,)).rowcount, 0)
                    conn.execute("SELECT set_config('income.weekly_mileage','on',true)")
                    with self.assertRaises(psycopg.errors.InsufficientPrivilege), conn.transaction():
                        conn.execute("""INSERT INTO income_optimizer.mileage_weeks(person_id,week_ending,work_miles,total_miles)
                                     VALUES (%s,'2026-05-17',1,2)""", (pid,))
                for path, forbidden_keys in ((query+f"&household={hid}",("income","expenses","mileage","rows")),
                    (root+"/history/2026-05?end=2026-05-31",("records",)),
                    (root+"/history/2026-05?end=2026-05-31&kind=expense",("records",)),
                    (root+"/history/2026-05?end=2026-05-31&kind=mileage",("records",)),
                    (root+"/history/2026-05/summary?end=2026-05-31",("income","expenses","rows")),
                    (root+"/recent-source-weeks?kind=income&as_of=2026-05-31",("groups",)),
                    (root+"/weekly-sheet?year=2026",("weeks",)),
                    (root+"/income-sources?category=gig",("sources",)),
                    (root+"/expense-tags?category=work",("sources",)),
                    (root+"/reminders",("reminders",))):
                    with self.subTest(path=path):
                        response=call(path,"test-member")
                        if response.status_code==200:
                            for key in forbidden_keys:
                                self.assertFalse(response.json.get(key),f"Raw data in {key}")
                        else:
                            self.assertIn(response.status_code,(400,403,404))
                for path,payload in (
                    (root+"/records/income/remove",{"entry":str(entry),"confirm":"yes"}),
                    (root+"/records/expense/remove",{"entry":str(expense),"confirm":"yes"}),
                    (root+"/records/mileage/remove",{"person":str(pid),"date":"2026-05-10","confirm":"yes"}),
                    (root+"/records/mileage",{"person":str(pid),"date":"2026-05-17","work_miles":"1","total_miles":"2"}),
                ):
                    with self.subTest(path=path):
                        self.assertIn(call(path,"test-member",payload).status_code,(400,403,404))
                result=call(query).json
                self.assertEqual(result["gross"],"42.00")
                self.assertEqual(len(result["expenses"]),1)
                self.assertEqual(len(result["mileage"]),1)
            finally:
                with closing(connect()) as admin, admin.transaction():
                    admin.execute("DELETE FROM income_optimizer.household_members WHERE household_id=%s AND user_id=%s",(hid,accounts["test-member"]))

    def test_owner_preview_rejects_every_other_account_and_retains_sample(self):
        connect = psycopg.connect
        owner = UUID(int=83)
        other = UUID(int=84)

        def local_connection(_dsn, **options):
            self.assertEqual(options.pop("sslmode"), "verify-full")
            options.pop("sslrootcert")
            options.pop("gssencmode")
            conn = connect(**options)
            conn.execute("SET ROLE income_cloud")
            return conn

        with patch.dict(os.environ, CLOUD_ENV | {"INCOME_PREVIEW_OWNER_ID": ""}):
            with self.assertRaisesRegex(RuntimeError, "INCOME_PREVIEW_OWNER_ID"):
                create_owner_preview()

        with patch.dict(os.environ, CLOUD_ENV | {"INCOME_PREVIEW_OWNER_ID": str(owner)}), patch(
            "expo_api.verify_user",
            side_effect=lambda _url, _key, header: {"Bearer owner": owner, "Bearer other": other}.get(header),
        ), patch("expo_api.psycopg.connect", side_effect=local_connection):
            client = create_owner_preview().test_client()

            def request(client, path, token="", payload=None):
                return client.open(
                    "/api/v1" + path, base_url="https://ledger.test", json=payload,
                    method="GET" if payload is None else "POST",
                    headers={"Authorization": "Bearer " + token},
                )

            dashboard = "/dashboard?start=2026-01-01&end=2026-12-31"
            self.assertEqual(client.get("/healthz", base_url="https://ledger.test").status_code, 204)
            self.assertEqual(request(client, dashboard).status_code, 401)
            self.assertEqual(request(client, "/account", "other", {}).status_code, 403)
            self.assertEqual(request(client, dashboard, "other").status_code, 403)
            self.assertEqual(request(client, "/account", "owner", {}).status_code, 200)
            report = request(client, dashboard, "owner").json
            household = report["selected"]["id"]
            person = report["rows"][0]["person_id"]
            records = f"/households/{household}/records/income"
            payment = dict(person=str(person), date="2026-06-01", category="gig", amount="20.00", note="Sample only")
            self.assertEqual(request(client, records, "other", payment).status_code, 403)
            self.assertEqual(request(client, f"/households/{household}/income-sources", "owner", {"category":"gig","name":"Sample only"}).status_code, 201)
            self.assertEqual(request(client, records, "owner", payment).status_code, 201)

            reopened = create_owner_preview().test_client()
            self.assertEqual(request(reopened, "/account", "owner", {}).status_code, 200)
            after = request(reopened, dashboard, "owner").json
            self.assertEqual(after["gross"], "20.00")
            self.assertEqual(len(after["income"]), 1)
            order = dict(entry=str(after["income"][0]["id"]), confirm="yes")
            self.assertEqual(request(reopened, records + "/remove", "other", order).status_code, 403)
            self.assertEqual(request(reopened, records + "/remove", "owner", order).status_code, 200)
            self.assertEqual(request(create_owner_preview().test_client(), dashboard, "owner").json["income"], [])

    def test_preview_notice_is_explicit_versioned_and_owner_scoped(self):
        from expo_api import PREVIEW_NOTICE
        connect = psycopg.connect

        def local_connection(_dsn, **options):
            for key in ("sslmode", "sslrootcert", "gssencmode"):
                options.pop(key)
            conn = connect(**options)
            conn.execute("SET ROLE income_cloud")
            return conn

        env = CLOUD_ENV | {"INCOME_PREVIEW_OWNER_ID": str(USERS["alice"]), "INCOME_PREVIEW_CONSENT": "1"}
        with patch.dict(os.environ, env), patch(
            "expo_api.verify_user", side_effect=lambda _url, _key, header: USERS.get(header.removeprefix("Bearer "))
        ), patch("expo_api.psycopg.connect", side_effect=local_connection):
            client = create_owner_preview().test_client()

            def call(path, user="alice", payload=None):
                return client.open("/api/v1" + path, base_url="https://ledger.test", json=payload,
                                   method="GET" if payload is None else "POST",
                                   headers={"Authorization": "Bearer " + user})

            self.assertEqual(call("/preview-notice", "bob", {"version": PREVIEW_NOTICE}).status_code, 403)
            self.assertFalse(call("/preview-notice").json["accepted"])
            self.assertEqual(call("/dashboard").status_code, 428)
            self.assertEqual(call("/households/1/benefits/summary").status_code, 428)
            self.assertEqual(call("/benefits/household").status_code, 428)
            self.assertEqual(call("/preview-notice", payload={"version": "outdated"}).status_code, 409)
            self.assertTrue(call("/preview-notice", payload={"version": PREVIEW_NOTICE}).json["accepted"])
            self.assertTrue(call("/preview-notice").json["accepted"])
            self.assertEqual(call("/dashboard").status_code, 200)
            self.assertEqual(call("/account", payload={}).status_code, 200)
            household = call("/dashboard").json["selected"]["id"]
            auto_route = f"/households/{household}/benefits/summary"
            self.assertFalse(call(auto_route).json["configured"])
            self.assertEqual(call(auto_route + "?as_of=1900-01-01").status_code, 400)
            self.assertEqual(call("/households/999999/benefits/summary").status_code, 400)
            self.assertIsNone(call("/benefits/household").json["household_size"])
            self.assertEqual(call("/benefits/household", payload={"household_size": "4", "state": "XX"}).status_code, 400)
            saved = call("/benefits/household", payload={"household_size": "4", "state": "WA"}).json
            self.assertEqual((saved["household_size"], saved["state"]), (4, "WA"))
            self.assertIn("WA", saved["verified_states"])
            self.assertNotIn("TX", saved["verified_states"])
            self.assertIn("ID", saved["verified_states"])
            legacy = call("/benefits/household", payload={"household_size": "5"}).json
            self.assertEqual((legacy["household_size"], legacy["state"]), (5, "WA"))
            self.assertEqual(call("/benefits/household").json["state"], "WA")
            compare = dict(state="WA", program="adult_expansion", household_size="5", month="2026-12", monthly_income="3500")
            benchmark = call("/benefits/medicaid", payload=compare).json
            self.assertEqual((benchmark["limit_basis"], benchmark["monthly_limit"]), ("published_state_limit", "4449.00"))
            unavailable = call("/benefits/medicaid", payload=compare | {"state": "TX"}).json
            self.assertEqual(unavailable["status"], "not_enough_info")
            self.assertIsNone(unavailable["monthly_limit"])
            self.assertEqual(call("/benefits/medicaid", payload=compare | {"state": "ID"}).json["monthly_limit"], "4449.00")
            self.assertEqual(call("/benefits/household", user="bob").status_code, 403)
            self.assertEqual(call(auto_route, user="bob").status_code, 403)
            auto = call(auto_route).json
            self.assertTrue(auto["configured"])
            self.assertEqual(len(auto["periods"]), 2)
            for period in auto["periods"]:
                if "2026-07" <= period["month"] <= "2026-12":
                    self.assertEqual(period["limit_basis"], "published_state_limit")
                else:
                    self.assertIsNone(period["monthly_limit"])

        with closing(connect()) as conn, conn.transaction():
            conn.execute("SET LOCAL ROLE income_cloud")
            conn.execute("SELECT set_config('income.user_id', %s, true)", (str(USERS["bob"]),))
            for table in ("preview_acknowledgments", "benefits_household_setup"):
                self.assertEqual(conn.execute(f"SELECT count(*) FROM income_optimizer.{table}").fetchone()[0], 0)

    def test_review_dismissal_is_persistent_scoped_and_never_changes_income(self):
        from datetime import date
        from expo_api import PREVIEW_NOTICE
        connect = psycopg.connect
        owner = UUID(int=9341)
        outsider = UUID(int=9342)
        class FixedDate(date):
            @classmethod
            def today(cls):
                return cls(2026, 12, 27)

        def local_connection(_dsn, **options):
            for name in ("sslmode", "sslrootcert", "gssencmode"):
                options.pop(name)
            conn = connect(**options)
            conn.execute("SET ROLE income_cloud")
            return conn

        env = CLOUD_ENV | {"INCOME_PREVIEW_OWNER_ID": str(owner), "INCOME_PREVIEW_CONSENT": "1"}
        with patch.dict(os.environ, env), patch("expo_api.date", FixedDate), patch(
            "expo_api.verify_user", side_effect=lambda _url, _key, header: {"Bearer owner": owner, "Bearer other": outsider}.get(header)
        ), patch("expo_api.psycopg.connect", side_effect=local_connection):
            client = create_owner_preview().test_client()
            def call(path, payload=None, user="owner"):
                return client.open("/api/v1"+path, base_url="https://ledger.test", json=payload,
                                   method="GET" if payload is None else "POST",
                                   headers={"Authorization": "Bearer "+user})

            self.assertEqual(call("/preview-notice", {"version": PREVIEW_NOTICE}).status_code, 200)
            self.assertEqual(call("/account", {}).status_code, 200)
            dashboard = call("/dashboard?start=2026-01-01&end=2026-12-27").json
            hid, pid = dashboard["selected"]["id"], dashboard["rows"][0]["person_id"]
            self.assertEqual(call("/benefits/household", {"household_size":"1","state":"ID"}).status_code, 200)
            root = f"/households/{hid}"
            route = root + "/benefits/review"
            summary = root + "/benefits/summary?as_of=2026-12-27"
            self.assertEqual(call(root + "/income-sources", {"category":"gig","name":"Fixture gig"}).status_code, 201)
            self.assertEqual(call(root + "/expense-tags", {"category":"work","name":"Fixture cost"}).status_code, 201)
            self.assertEqual(call(root + "/records/income", {"person":str(pid),"date":"2026-12-15",
                "category":"gig","amount":"20","note":"Fixture gig"}).status_code, 201)
            expense = {"person":str(pid),"date":"2026-12-15","category":"work","amount":"50","note":"","tag":"Fixture cost"}
            self.assertEqual(call(root + "/records/expense", expense).status_code, 201)

            def current():
                return call(summary).json["periods"][1]
            def alert(period, kind):
                return next(a for a in period["review_alerts"] if a["kind"] == kind)
            original = current()
            loss = alert(original, "business_loss")
            self.assertFalse(loss["dismissed"])
            payload = {"as_of":"2026-12-27","month":"2026-12","kind":"business_loss",
                       "token":loss["token"],"action":"dismiss"}
            self.assertEqual(call(route, payload, user="other").status_code, 403)
            self.assertEqual(call(route, payload | {"token":"0"*64}).status_code, 409)
            self.assertEqual(call(route, payload).status_code, 200)
            self.assertEqual(call(route, payload).status_code, 200)
            after = current()
            self.assertTrue(alert(after, "business_loss")["dismissed"])
            self.assertFalse(alert(after, "mileage")["dismissed"])
            self.assertEqual(after["review_estimate"], original["review_estimate"])
            ledger = call("/dashboard?start=2026-01-01&end=2026-12-27").json
            self.assertEqual(ledger["gross"], "20.00")
            self.assertEqual(ledger["net"], "-30.00")
            self.assertTrue(alert(ledger["monthly"][-1]["benefits"], "business_loss")["dismissed"])
            self.assertEqual(call(route, payload | {"action":"restore"}).status_code, 200)
            self.assertFalse(alert(current(), "business_loss")["dismissed"])
            self.assertEqual(call(route, payload).status_code, 200)
            self.assertEqual(call(root + "/records/expense/update", expense | {
                "entry":str(ledger["expenses"][0]["id"]), "amount":"60"}).status_code, 200)
            self.assertFalse(alert(current(), "business_loss")["dismissed"])
            self.assertEqual(call(route, payload).status_code, 409)



class VercelPreviewGate(unittest.TestCase):
    def test_production_and_unenabled_preview_serve_no_app(self):
        from app import create_vercel_preview

        for mode, enabled in (("production", "1"), ("development", "1"), ("preview", "0")):
            with self.subTest(mode=mode), patch.dict(
                os.environ, {"VERCEL_ENV": mode, "INCOME_VERCEL_PREVIEW": enabled}
            ):
                client = create_vercel_preview().test_client()
                self.assertEqual(client.get("/").status_code, 404)
                self.assertEqual(client.get("/api/v1/dashboard").status_code, 404)

    def test_readiness_verifies_both_tls_connections_before_role_switch(self):
        from app import create_vercel_preview
        from flask import Flask
        from pathlib import Path
        from release_config import PublicRelease

        for public in (False, True):
            env = {"VERCEL_ENV":"production" if public else "preview",
                   "INCOME_VERCEL_PREVIEW":"0" if public else "1",
                   "INCOME_VERCEL_RELEASE":"1" if public else "0",
                   "VERCEL_URL":"owner-preview.vercel.app","INCOME_RELEASE_HOST":"public.example.test",
                   "INCOME_DATABASE_URL":"fixture-only",
                   "INCOME_DATABASE_CA_PEM":"-----BEGIN CERTIFICATE-----\nfixture-only"}
            for frontend_ssl, backend, role_ok, expected in (
                (True, {"ssl":True}, True, 200),
                (True, {"ssl":True}, False, 503),
                (False, {"ssl":True}, True, 503),
                (True, {"ssl":False}, True, 503),
                (True, None, True, 503),
                (None, {"ssl":True}, True, 503),
            ):
                with self.subTest(public=public, frontend_ssl=frontend_ssl, backend=backend, role_ok=role_ok):
                    with patch.dict(os.environ,env), \
                         patch("app.create_owner_preview",return_value=Flask("fixture-owner")), \
                         patch("app.create_api",return_value=Flask("fixture-public")), \
                         patch("app.load_release",return_value=PublicRelease("public.example.test","release-v1:fixture","turnstile")), \
                         patch("app.verify_release_auth_settings"), \
                         patch("app.psycopg.connect") as connect, \
                         patch("app.prepare_runtime_role") as role:
                        conn=connect.return_value.__enter__.return_value
                        conn.pgconn.ssl_in_use=frontend_ssl
                        conn.execute.return_value.fetchone.return_value=backend
                        def after_tls(connection, *, public=False):
                            # Exactly one backend stat lookup occurs, and must
                            # occur before SET LOCAL ROLE; afterwards it may
                            # return no row on the session pooler.
                            connection.execute.assert_called_once_with("SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()")
                            connection.execute.return_value.fetchone.return_value=None
                            return role_ok
                        role.side_effect=after_tls
                        app=create_vercel_preview()
                        cert=Path(os.environ["INCOME_DATABASE_CA"])
                        self.addCleanup(cert.unlink, missing_ok=True)
                        response=app.test_client().get("/readyz")
                        self.assertEqual(response.status_code,expected)
                        self.assertEqual(response.json,{"ready": expected==200})
                        kwargs=connect.call_args.kwargs
                        self.assertEqual(kwargs["sslmode"],"verify-full")
                        self.assertEqual(kwargs["sslrootcert"],str(cert))
                        self.assertEqual(kwargs["gssencmode"],"disable")
                        if frontend_ssl is True and backend and backend["ssl"] is True:
                            role.assert_called_once_with(conn,public=public)
                        else:
                            role.assert_not_called()
                        if frontend_ssl is not True:
                            conn.execute.assert_not_called()
