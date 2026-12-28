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
from release_config import InviteRelease, load_invite_release, policy_digest, verify_invite_auth_settings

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
