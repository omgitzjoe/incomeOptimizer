"""Vercel entrypoint: protected preview or explicitly gated public or invite-only release."""
import os
from pathlib import Path
import re
import tempfile

from flask import Flask, jsonify
import psycopg

from expo_api import create_owner_preview, create_api, PUBLIC_STATIC
from release_config import load_release, verify_release_auth_settings


def create_vercel_preview():
    environment = os.getenv("VERCEL_ENV")
    owner = environment == "preview" and os.getenv("INCOME_VERCEL_PREVIEW") == "1"
    release = environment == "production" and os.getenv("INCOME_VERCEL_RELEASE") == "1"
    if release and os.getenv("INCOME_VERCEL_PREVIEW") == "1":
        raise RuntimeError("Use a separate release configuration from the private preview.")
    if not (owner or release):
        inactive = Flask(__name__, static_folder=None)
        return inactive

    # Owner preview only accepts its deployment-specific host. Release uses
    # its explicitly configured stable HTTPS hostname.
    hostname = os.environ["VERCEL_URL" if owner else "INCOME_RELEASE_HOST"]
    if owner and not re.fullmatch(r"[a-z0-9-]+\.vercel\.app", hostname):
        raise RuntimeError("Expected the unique Vercel preview deployment hostname.")
    certificate = os.environ["INCOME_DATABASE_CA_PEM"]
    if not certificate.startswith("-----BEGIN CERTIFICATE-----"):
        raise RuntimeError("Set the Supabase database CA certificate as PEM.")
    with tempfile.NamedTemporaryFile(prefix="income-preview-ca-", suffix=".pem", mode="w", delete=False) as ca:
        ca.write(certificate)
        ca.write("\n")
        os.environ["INCOME_DATABASE_CA"] = str(Path(ca.name))
    os.environ["INCOME_APP_HOST"] = hostname
    configuration = load_release(PUBLIC_STATIC) if release else None
    if configuration:
        verify_release_auth_settings(configuration)
    app = create_owner_preview() if owner else create_api(release=configuration)

    # Access to this preview host is independently gated by Vercel Authentication.
    @app.get("/readyz")
    def ready():
        try:
            with psycopg.connect(
                os.environ["INCOME_DATABASE_URL"], sslmode="verify-full",
                sslrootcert=os.environ["INCOME_DATABASE_CA"], gssencmode="disable",
                connect_timeout=5,
            ) as conn:
                safe, = conn.execute("""
                   SELECT current_user = 'income_cloud' AND count(*) = 6
                       AND bool_and(row_security_active(c.oid))
                       AND coalesce((SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()), false)
                   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
                   WHERE n.nspname='income_optimizer' AND c.relname IN (
                     'households','household_members','people','income_entries','expense_entries','mileage_weeks'
                   )
                """).fetchone()
                if safe:
                    return jsonify(ready=True)
        except psycopg.Error:
            pass
        return jsonify(ready=False), 503

    return app


app = create_vercel_preview()
