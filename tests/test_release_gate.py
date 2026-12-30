"""Release-mode guard tests. Never contact hosted services or user data."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from uuid import UUID

import psycopg

from expo_api import create_api, PREVIEW_NOTICE
from release_config import InviteRelease, PublicRelease, load_invite_release, load_release, policy_digest, verify_invite_auth_settings, verify_release_auth_settings

A = UUID("00000000-0000-4000-8000-000000000001")
B = UUID("00000000-0000-4000-8000-000000000002")
C = UUID("00000000-0000-4000-8000-000000000003")
HOST = "beta.example.com"
VERSION = "release-v1:" + "a" * 64


class ReleaseConfiguration(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.static = Path(self.directory.name)
        for name in ("privacy.html", "terms.html", "account-deletion.html"):
            (self.static / name).write_text("<html>Reviewed fictional policy " + name + "</html>")
        self.env = {"INCOME_RELEASE_MODE": "invite-only", "INCOME_RELEASE_HOST": HOST,
                    "VERCEL_URL": "deployment-example.vercel.app",
                    "INCOME_RELEASE_ALLOWED_USERS": str(A), "INCOME_ACCOUNT_DELETION": "1",
                    "INCOME_RELEASE_POLICY_DIGEST": policy_digest(self.static)}

    def test_release_policy_content_bound(self):
        config = load_invite_release(self.static, self.env)
        self.assertEqual(config.host, HOST)
        self.assertEqual(config.allowed_users, frozenset({A}))
        self.assertEqual(config.policy_version, "release-v1:" + self.env["INCOME_RELEASE_POLICY_DIGEST"])
        (self.static / "terms.html").write_text("Changed exact reviewed policy")
        with self.assertRaises(RuntimeError):
            load_invite_release(self.static, self.env)

    def test_no_release_with_drafts_even_if_digest_matches(self):
        (self.static / "privacy.html").write_text("Release candidate: not yet a published policy.")
        self.env["INCOME_RELEASE_POLICY_DIGEST"] = policy_digest(self.static)
        with self.assertRaises(RuntimeError):
            load_invite_release(self.static, self.env)

    def test_invalid_modes_hosts_and_allowlists_fail_closed(self):
        cases = [
            {"INCOME_RELEASE_MODE": "public"},
            {"INCOME_RELEASE_ALLOWED_USERS": ""},
            {"INCOME_RELEASE_ALLOWED_USERS": "not-a-uuid"},
            {"INCOME_RELEASE_ALLOWED_USERS": f"{A},{A}"},
            {"INCOME_RELEASE_ALLOWED_USERS": ",".join(str(UUID(int=i)) for i in range(1, 32))},
            {"INCOME_RELEASE_HOST": "http://beta.example.com"},
            {"INCOME_RELEASE_HOST": self.env["VERCEL_URL"]},
            {"INCOME_RELEASE_HOST": "beta.example.com/"},
            {"INCOME_ACCOUNT_DELETION": ""},
        ]
        for change in cases:
            with self.subTest(change=change), self.assertRaises(RuntimeError):
                load_invite_release(self.static, self.env | change)

    def test_provider_signup_guard(self):
        config = {"SUPABASE_URL": "https://fixture.supabase.co",
                  "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_fixture"}
        base = {"disable_signup": True, "mailer_autoconfirm": False,
                "external": {"anonymous_users": False}}
        with patch("release_config.urlopen") as opened:
            opened.return_value.__enter__.return_value.read.return_value = json.dumps(base).encode()
            verify_invite_auth_settings(config)
            for change in ({"disable_signup": False}, {"mailer_autoconfirm": True},
                           {"external": {"anonymous_users": True}}, {"external": {}}):
                opened.return_value.__enter__.return_value.read.return_value = json.dumps(base | change).encode()
                with self.assertRaises(RuntimeError):
                    verify_invite_auth_settings(config)

    def public_env(self):
        return self.env | {"INCOME_RELEASE_MODE":"public", "INCOME_RELEASE_ALLOWED_USERS":"",
                           "INCOME_PUBLIC_AUTH_REVIEWED":"1", "INCOME_PUBLIC_AUTH_PROTECTION":"turnstile",
                           "EXPO_PUBLIC_TURNSTILE_SITE_KEY":"fixture_public_key",
                           "INCOME_PUBLIC_EMAIL_HOURLY_LIMIT":"3"}

    def test_public_release_requires_review_explicit_budget_and_no_invites(self):
        env = self.public_env()
        config = load_release(self.static, env)
        self.assertIsInstance(config, PublicRelease)
        self.assertEqual(config.host, HOST)
        for change in ({"INCOME_PUBLIC_AUTH_REVIEWED": ""}, {"INCOME_PUBLIC_AUTH_PROTECTION": "none"},
                       {"INCOME_PUBLIC_EMAIL_HOURLY_LIMIT": "4"}, {"INCOME_RELEASE_ALLOWED_USERS": str(A)},
                       {"INCOME_ACCOUNT_DELETION": "0"}, {"INCOME_PUBLIC_AUTH_PROTECTION":"rate-limited"}, {"EXPO_PUBLIC_TURNSTILE_SITE_KEY":""}):
            with self.subTest(change=change), self.assertRaises(RuntimeError):
                load_release(self.static, env | change)
        self.assertIsInstance(load_release(self.static, env | {"INCOME_PUBLIC_AUTH_PROTECTION":"turnstile",
            "EXPO_PUBLIC_TURNSTILE_SITE_KEY":"fixture_public_key"}), PublicRelease)
        (self.static / "privacy.html").write_text("Release candidate.")
        with self.assertRaises(RuntimeError):
            load_release(self.static, env | {"INCOME_RELEASE_POLICY_DIGEST":policy_digest(self.static)})

    def test_reviewed_current_policy_files_load_only_with_exact_digest(self):
        static = Path(__file__).resolve().parents[1] / "static"
        env = self.public_env()
        for name in ("privacy.html", "terms.html", "account-deletion.html"):
            self.assertIn("December 30, 2026", (static / name).read_text(encoding="utf-8"))
        digest = policy_digest(static)
        with self.assertRaises(RuntimeError):
            load_release(static, env)
        config = load_release(static, env | {"INCOME_RELEASE_POLICY_DIGEST": digest})
        self.assertEqual(config.policy_version, "release-v1:" + digest)

    def test_public_provider_requires_signup_confirmed_email_and_no_other_providers(self):
        release = load_release(self.static, self.public_env())
        config = {"SUPABASE_URL":"https://fixture.supabase.co","SUPABASE_PUBLISHABLE_KEY":"sb_publishable_fixture",
                  "EXPO_PUBLIC_SUPABASE_URL":"https://fixture.supabase.co","EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY":"sb_publishable_fixture"}
        base = {"disable_signup":False,"mailer_autoconfirm":False,"external":{"email":True,"anonymous_users":False}}
        with patch("release_config.urlopen") as opened:
            opened.return_value.__enter__.return_value.read.return_value = json.dumps(base).encode()
            verify_release_auth_settings(release, config)
            for change in ({"disable_signup":True},{"mailer_autoconfirm":True},
                           {"external":{"anonymous_users":False}},{"external":{"email":True,"anonymous_users":True}},
                           {"external":{"email":True,"anonymous_users":False,"google":True}}):
                opened.return_value.__enter__.return_value.read.return_value = json.dumps(base | change).encode()
                with self.assertRaises(RuntimeError):
                    verify_release_auth_settings(release, config)


@unittest.skipUnless(os.getenv("PGDATABASE", "").endswith("_cloud_test"), "disposable cloud DB required")
class InviteReleaseAPI(unittest.TestCase):
    def setUp(self):
        connect = psycopg.connect
        def fixture_connect(_dsn, **options):
            options.pop("sslmode"); options.pop("sslrootcert"); options.pop("gssencmode")
            con = connect(**options)
            con.execute("SET ROLE income_cloud")
            return con
        env = {"INCOME_EXPO_CLOUD":"1", "INCOME_EXPO_DEMO":"",
               "INCOME_ACCOUNT_DELETION":"1", "INCOME_APP_HOST":HOST,
               "SUPABASE_URL":"https://fixture.supabase.co", "SUPABASE_PUBLISHABLE_KEY":"sb_publishable_fixture",
               "INCOME_DATABASE_URL":"user=income_cloud", "INCOME_DATABASE_CA":"fixture.pem"}
        for item in (patch.dict(os.environ, env), patch("expo_api.psycopg.connect", side_effect=fixture_connect),
                     patch("expo_api.verify_user", side_effect=lambda _url,_key,h: {"Bearer a":A,"Bearer b":B,"Bearer c":C}.get(h))):
            item.start(); self.addCleanup(item.stop)
        self.client = create_api(release=InviteRelease(HOST, frozenset({A,B}), VERSION)).test_client()

    def call(self, token, path, data=None, host=HOST):
        headers = {"Authorization":"Bearer " + token} if token else {}
        return self.client.open(path, base_url="https://" + host, method="GET" if data is None else "POST",
                                json=data, headers=headers)

    def test_invited_only_new_policy_and_deletion_without_acceptance(self):
        for path in ("/privacy","/terms","/account-deletion"):
            with self.call(None,path) as response:
                self.assertEqual(response.status_code,200)
        self.assertEqual(self.call(None,"/api/v1/preview-notice").status_code,401)
        self.assertEqual(self.call("c","/api/v1/account",{}).status_code,403)
        self.assertEqual(self.call("c","/api/v1/account/deletion").status_code,403)
        self.assertEqual(self.call("a","/api/v1/account",{},host="wrong.example.com").status_code,400)
        self.assertEqual(self.call("a","/api/v1/account",{}).status_code,428)
        n=self.call("a","/api/v1/preview-notice").json
        self.assertEqual(n["version"],VERSION)
        self.assertFalse(n["accepted"])
        self.assertEqual(self.call("a","/api/v1/preview-notice",{"version":PREVIEW_NOTICE}).status_code,409)
        self.assertTrue(self.call("a","/api/v1/preview-notice",{"version":VERSION}).json["accepted"])
        self.assertEqual(self.call("a","/api/v1/account",{}).status_code,200)
        self.assertEqual(self.call("a","/api/v1/dashboard?start=2026-01-01&end=2026-12-31").status_code,200)
        self.assertFalse(self.call("b","/api/v1/preview-notice").json["accepted"])
        self.assertEqual(self.call("b","/api/v1/account/deletion",{"confirmation":"DELETE MY ACCOUNT"}).status_code,202)
        self.assertEqual(self.call("b","/api/v1/account",{}).status_code,423)

@unittest.skipUnless(os.getenv("PGDATABASE", "").endswith("_cloud_test"), "disposable cloud DB required")
class PublicReleaseAPI(unittest.TestCase):
    def test_verified_new_accounts_are_isolated_and_deletion_blocks_sessions(self):
        users = {key: UUID(int=number) for key,number in (("former-uninvited",91),("new-user",92))}
        connect = psycopg.connect
        def fixture_connect(_dsn, **options):
            options.pop("sslmode"); options.pop("sslrootcert"); options.pop("gssencmode")
            con = connect(**options)
            con.execute("SET SESSION AUTHORIZATION income_public")
            return con
        env = {"INCOME_EXPO_CLOUD":"1", "INCOME_EXPO_DEMO":"",
               "INCOME_ACCOUNT_DELETION":"1","INCOME_APP_HOST":HOST,
               "SUPABASE_URL":"https://fixture.supabase.co","SUPABASE_PUBLISHABLE_KEY":"sb_publishable_fixture",
               "INCOME_DATABASE_URL":"user=income_cloud","INCOME_DATABASE_CA":"fixture.pem"}
        def verify(_url,_key,header,*,require_verified_email=False):
            self.assertTrue(require_verified_email)
            return users.get(header.removeprefix("Bearer "))
        from runtime_role import prepare_runtime_role
        with connect(autocommit=True) as admin:
            admin.execute("ALTER ROLE income_public LOGIN")
        self.addCleanup(self.disable_public_fixture_role, connect)
        # Before the role switch the new login has no ambient ledger access.
        with connect(row_factory=psycopg.rows.dict_row) as conn:
            conn.execute("SET SESSION AUTHORIZATION income_public")
            self.assertEqual(conn.execute("SELECT current_user AS role").fetchone()["role"], "income_public")
            self.assertFalse(conn.execute("SELECT has_table_privilege(current_user,c.oid,'SELECT') AS can_read FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='income_optimizer' AND c.relname='households'").fetchone()["can_read"])
            self.assertTrue(prepare_runtime_role(conn, public=True))
            self.assertEqual(conn.execute("SELECT current_user AS role").fetchone()["role"], "income_cloud")
        with connect(row_factory=psycopg.rows.dict_row) as conn:
            conn.execute("SET ROLE income_cloud")
            self.assertFalse(prepare_runtime_role(conn, public=True))  # wrong login
            self.assertTrue(prepare_runtime_role(conn))  # unchanged owner runtime
        with patch.dict(os.environ,env), patch("expo_api.psycopg.connect",side_effect=fixture_connect), patch("expo_api.verify_user",side_effect=verify):
            client=create_api(release=PublicRelease(HOST,VERSION,"turnstile")).test_client()
            def call(token,path,data=None):
                return client.open(path,base_url="https://"+HOST,method="GET" if data is None else "POST",
                    json=data,headers={"Authorization":"Bearer "+token} if token else {})
            for token in ("","revoked","unverified"):
                self.assertEqual(call(token,"/api/v1/account",{}).status_code,401)
            ids={}
            for token in users:
                self.assertEqual(call(token,"/api/v1/account",{}).status_code,428)
                self.assertEqual(call(token,"/api/v1/preview-notice",{"version":PREVIEW_NOTICE}).status_code,409)
                self.assertEqual(call(token,"/api/v1/preview-notice",{"version":VERSION}).status_code,200)
                self.assertEqual(call(token,"/api/v1/account",{}).status_code,200)
                result=call(token,"/api/v1/dashboard?start=2026-01-01&end=2026-12-31")
                self.assertEqual(result.status_code,200)
                ids[token]=result.json["selected"]["id"]
            self.assertNotEqual(ids["former-uninvited"],ids["new-user"])
            household=ids["former-uninvited"]
            self.assertEqual(call("new-user",f"/api/v1/dashboard?household={household}&start=2026-01-01&end=2026-12-31").status_code,400)
            self.assertEqual(call("new-user",f"/api/v1/households/{household}/people",{"name":"Forbidden"}).status_code,400)
            # Runtime-role switch must preserve triggers that depend on the exact
            # current_user. A direct write with an unregistered source must fail.
            aid = users["former-uninvited"]
            with connect(row_factory=psycopg.rows.dict_row) as conn:
                conn.execute("SET SESSION AUTHORIZATION income_public")
                self.assertTrue(prepare_runtime_role(conn, public=True))
                conn.execute("SELECT set_config('income.user_id',%s,true)",(str(aid),))
                person = conn.execute("SELECT id FROM income_optimizer.people WHERE household_id=%s",(household,)).fetchone()["id"]
                with self.assertRaises(psycopg.errors.CheckViolation), conn.transaction():
                    conn.execute("INSERT INTO income_optimizer.income_entries(person_id,received_on,kind,amount,source) VALUES (%s,'2026-12-01','gig',1,'Unsaved fixture')",(person,))

            self.assertEqual(call("former-uninvited","/api/v1/account/deletion",{"confirmation":"DELETE MY ACCOUNT"}).status_code,202)
            self.assertEqual(call("former-uninvited","/api/v1/account",{}).status_code,423)
            self.assertEqual(call("new-user","/api/v1/account",{}).status_code,200)


    @staticmethod
    def disable_public_fixture_role(connect):
        with connect(autocommit=True) as admin:
            admin.execute("ALTER ROLE income_public NOLOGIN")
