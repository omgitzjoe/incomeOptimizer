"""Vercel entrypoint for the protected owner preview; never serve on production."""
import os
from pathlib import Path
import re
import tempfile

from flask import Flask, jsonify
import psycopg

from expo_api import create_owner_preview


def create_vercel_preview():
    if os.getenv("VERCEL_ENV") != "preview" or os.getenv("INCOME_VERCEL_PREVIEW") != "1":
        inactive = Flask(__name__, static_folder=None)
        return inactive

    # Serve only the unique preview hostname, never a production or branch alias.
    hostname = os.environ["VERCEL_URL"]
    if not re.fullmatch(r"[a-z0-9-]+\.vercel\.app", hostname):
        raise RuntimeError("Expected the unique Vercel preview deployment hostname.")
    certificate = os.environ["INCOME_DATABASE_CA_PEM"]
    if not certificate.startswith("-----BEGIN CERTIFICATE-----"):
        raise RuntimeError("Set the Supabase database CA certificate as PEM.")
    with tempfile.NamedTemporaryFile(prefix="income-preview-ca-", suffix=".pem", mode="w", delete=False) as ca:
        ca.write(certificate)
        ca.write("\n")
        os.environ["INCOME_DATABASE_CA"] = str(Path(ca.name))
    os.environ["INCOME_APP_HOST"] = hostname
    app = create_owner_preview()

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
