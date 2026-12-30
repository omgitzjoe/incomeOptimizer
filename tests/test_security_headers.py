"""Security policy tests use a disposable Flask request; no cloud requests."""
import os
import unittest
from unittest.mock import patch

from flask import Flask, jsonify, request

from security_headers import apply_security_headers
from expo_api import create_api


class SecurityHeadersTest(unittest.TestCase):
    def fixture(self, cloud, auth_url=None, turnstile=False):
        app = Flask(__name__)

        @app.after_request
        def security(response):
            return apply_security_headers(response, request, cloud=cloud, auth_url=auth_url, turnstile=turnstile)

        @app.get("/")
        def index():
            return "<html>Fixture</html>"

        @app.get("/api/v1/dashboard")
        def dashboard():
            return jsonify(error="Sign in"), 401

        return app.test_client()

    def test_cloud_policy_allows_only_configured_auth_origin(self):
        client = self.fixture(True, "https://fixture.supabase.co")
        for path in ("/", "/api/v1/dashboard", "/not-found"):
            result = client.get(path)
            csp = result.headers["Content-Security-Policy"]
            self.assertIn("script-src 'self';", csp)
            self.assertIn("style-src 'self' 'unsafe-inline';", csp)
            self.assertIn("connect-src 'self' https://fixture.supabase.co wss://fixture.supabase.co;", csp)
            self.assertIn("frame-ancestors 'none';", csp)
            self.assertIn("object-src 'none';", csp)
            self.assertNotIn("'unsafe-eval'", csp)
            self.assertEqual(result.headers["Strict-Transport-Security"], "max-age=31536000")
            self.assertEqual(result.headers["Referrer-Policy"], "no-referrer")
            self.assertEqual(result.headers["X-Content-Type-Options"], "nosniff")
            self.assertEqual(result.headers["X-Frame-Options"], "DENY")
            self.assertIn("geolocation=()", result.headers["Permissions-Policy"])

    def test_turnstile_policy_only_permits_exact_challenge_origin(self):
        result = self.fixture(True, "https://fixture.supabase.co", True).get("/")
        csp = result.headers["Content-Security-Policy"]
        self.assertIn("script-src 'self' https://challenges.cloudflare.com;", csp)
        self.assertIn("frame-src https://challenges.cloudflare.com;", csp)
        self.assertNotIn("'unsafe-eval'", csp)
        self.assertNotIn("*.cloudflare.com", csp)

    def test_actual_owner_and_public_apps_can_opt_in_to_csp_challenge(self):
        from release_config import PublicRelease
        env = {
            "INCOME_EXPO_CLOUD":"1", "INCOME_EXPO_DEMO":"",
            "INCOME_ACCOUNT_DELETION":"1","INCOME_APP_HOST":"ledger.test",
            "INCOME_PREVIEW_OWNER_ID":"00000000-0000-4000-8000-000000000001",
            "SUPABASE_URL":"https://fixture.supabase.co","SUPABASE_PUBLISHABLE_KEY":"sb_publishable_fixture",
            "INCOME_DATABASE_URL":"user=income_cloud","INCOME_DATABASE_CA":"fixture.pem",
            "EXPO_PUBLIC_TURNSTILE_SITE_KEY":"fixture_public_key",
        }
        with patch.dict(os.environ, env):
            for app in (create_api(owner_preview=True),
                        create_api(release=PublicRelease("ledger.test", "release-v1:fixture", "turnstile"))):
                r=app.test_client().get("/privacy",base_url="https://ledger.test")
                self.assertEqual(r.status_code,200)
                self.assertIn("script-src 'self' https://challenges.cloudflare.com;",r.headers["Content-Security-Policy"])
                self.assertIn("frame-src https://challenges.cloudflare.com;",r.headers["Content-Security-Policy"])

    def test_native_widget_is_token_only_and_public_release_scoped(self):
        from release_config import PublicRelease
        env = {
            "INCOME_EXPO_CLOUD":"1", "INCOME_EXPO_DEMO":"",
            "INCOME_ACCOUNT_DELETION":"1","INCOME_APP_HOST":"ledger.test",
            "INCOME_PREVIEW_OWNER_ID":"00000000-0000-4000-8000-000000000001",
            "SUPABASE_URL":"https://fixture.supabase.co","SUPABASE_PUBLISHABLE_KEY":"sb_publishable_fixture",
            "INCOME_DATABASE_URL":"user=income_cloud","INCOME_DATABASE_CA":"fixture.pem",
            "EXPO_PUBLIC_TURNSTILE_SITE_KEY":"fixture_public_key",
        }
        with patch.dict(os.environ, env), patch("expo_api.psycopg.connect") as connect:
            app = create_api(release=PublicRelease("ledger.test", "release-v1:fixture", "turnstile"))
            client = app.test_client()
            result = client.get("/native-security-check", base_url="https://ledger.test")
            self.assertEqual(result.status_code, 200)
            self.assertIn('data-site-key="fixture_public_key"', result.get_data(as_text=True))
            self.assertNotIn("sb_publishable_fixture", result.get_data(as_text=True))
            self.assertIn("connect-src https://challenges.cloudflare.com;", result.headers["Content-Security-Policy"])
            self.assertNotIn("fixture.supabase.co", result.headers["Content-Security-Policy"])
            self.assertIn("form-action 'none'", result.headers["Content-Security-Policy"])
            self.assertEqual(result.headers["Cache-Control"], "no-store")
            js = client.get("/static/native-security-check.js", base_url="https://ledger.test")
            self.assertEqual(js.status_code, 200)
            self.assertIn("ReactNativeWebView.postMessage", js.get_data(as_text=True))
            js.close()
            self.assertEqual(client.get("/native-security-check", base_url="https://wrong.test").status_code, 400)
            self.assertEqual(create_api(owner_preview=True).test_client().get("/native-security-check", base_url="https://ledger.test").status_code, 404)
            with patch.dict(os.environ, {"EXPO_PUBLIC_TURNSTILE_SITE_KEY": "not valid"}):
                self.assertEqual(client.get("/native-security-check", base_url="https://ledger.test").status_code, 404)
            connect.assert_not_called()

    def test_auth_errors_are_not_cached_and_vary_by_authorization(self):
        response = self.fixture(True, "https://fixture.supabase.co").get("/api/v1/dashboard")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertIn("Authorization", response.vary)

    def test_actual_expo_entrypoint_applies_policy_to_signed_out_api(self):
        env = {
            "INCOME_EXPO_CLOUD": "1", "INCOME_EXPO_DEMO": "",
            "SUPABASE_URL": "https://fixture.supabase.co",
            "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_fixture",
            "INCOME_DATABASE_URL": "user=income_cloud",
            "INCOME_DATABASE_CA": "fixture.pem",
            "INCOME_APP_HOST": "ledger.test",
        }
        with patch.dict(os.environ, env):
            result = create_api().test_client().get(
                "/api/v1/dashboard", base_url="https://ledger.test",
            )
        self.assertEqual(result.status_code, 401)
        self.assertEqual(result.headers["Cache-Control"], "no-store")
        self.assertIn("Authorization", result.vary)
        self.assertIn("connect-src 'self' https://fixture.supabase.co", result.headers["Content-Security-Policy"])
        self.assertEqual(result.headers["Strict-Transport-Security"], "max-age=31536000")

    def test_public_policy_and_deletion_guidance_are_readable_without_session(self):
        env = {
            "INCOME_EXPO_CLOUD": "1", "INCOME_EXPO_DEMO": "",
            "SUPABASE_URL": "https://fixture.supabase.co",
            "SUPABASE_PUBLISHABLE_KEY": "sb_publishable_fixture",
            "INCOME_DATABASE_URL": "user=income_cloud",
            "INCOME_DATABASE_CA": "fixture.pem",
            "INCOME_APP_HOST": "ledger.test",
        }
        with patch.dict(os.environ, env), patch("expo_api.psycopg.connect") as connect:
            client = create_api().test_client()
            for route, title in (("/privacy", "Privacy Policy"), ("/terms", "Income Optimizer Terms of Use"), ("/account-deletion", "Delete your Income Optimizer account")):
                response = client.get(route, base_url="https://ledger.test")
                self.assertEqual(response.status_code, 200)
                self.assertIn(title, response.get_data(as_text=True))
                self.assertIn("December 30, 2026", response.get_data(as_text=True))
                self.assertIn("<strong>Version:</strong> 1.0", response.get_data(as_text=True))
                self.assertNotIn("Release candidate", response.get_data(as_text=True))
                self.assertIn("script-src 'self'", response.headers["Content-Security-Policy"])
                self.assertIn("no-referrer", response.headers["Referrer-Policy"])
                response.close()
            connect.assert_not_called()

    def test_local_demo_policy_does_not_force_https(self):
        response = self.fixture(False).get("/")
        self.assertNotIn("Strict-Transport-Security", response.headers)
        self.assertIn("connect-src 'self';", response.headers["Content-Security-Policy"])
        self.assertNotIn("supabase.co", response.headers["Content-Security-Policy"])


if __name__ == "__main__":
    unittest.main()
