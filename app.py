"""Vercel entrypoint for the protected owner preview; never serve on production."""
import os
from pathlib import Path
import re
import tempfile

from flask import Flask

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
    return create_owner_preview()


app = create_vercel_preview()
