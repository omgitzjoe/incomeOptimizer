"""Fail-closed configuration for a separately hosted, public or invite-only release.

The existing owner preview does not use this configuration. A release is
not enabled merely by building the project or by setting a public hostname.
"""
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
from urllib.request import Request, urlopen
from uuid import UUID

POLICY_FILES = ("privacy.html", "terms.html", "account-deletion.html")
NOTICE_PREFIX = "release-v1:"
DRAFT_MARKERS = ("release candidate", "not yet a published policy", "before release:",
                 "[set on publication]", "[set before publication]", "not ready to publish")


@dataclass(frozen=True)
class InviteRelease:
    host: str
    allowed_users: frozenset[UUID]
    policy_version: str


@dataclass(frozen=True)
class PublicRelease:
    host: str
    policy_version: str
    auth_protection: str


def policy_digest(static: Path) -> str:
    """Bind acknowledgment to exact policy bytes, including deletion instructions."""
    digest = hashlib.sha256()
    for name in POLICY_FILES:
        data = (static / name).read_bytes()
        if not data or len(data) > 262144:
            raise RuntimeError("Invalid release policy file.")
        digest.update(name.encode() + b"\0" + str(len(data)).encode() + b"\0" + data)
    return digest.hexdigest()


def load_release(static: Path, env=None) -> InviteRelease | PublicRelease:
    env = os.environ if env is None else env
    mode = env.get("INCOME_RELEASE_MODE")
    if mode not in ("invite-only", "public"):
        raise RuntimeError("Choose an explicitly configured release mode.")
    host = env.get("INCOME_RELEASE_HOST", "")
    if (not re.fullmatch(r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?", host)
            or "." not in host or ".." in host or host == env.get("VERCEL_URL")
            or host in {"localhost", "127.0.0.1"}):
        raise RuntimeError("Use a stable, exact HTTPS release hostname, separate from a preview URL.")
    if mode == "invite-only":
        raw = [part.strip() for part in env.get("INCOME_RELEASE_ALLOWED_USERS", "").split(",")]
        try:
            users = frozenset(UUID(part) for part in raw)
        except ValueError as exc:
            raise RuntimeError("Set the approved invite-only account UUIDs.") from exc
        if not 1 <= len(users) <= 30 or len(raw) != len(users) or any(user.int == 0 for user in users):
            raise RuntimeError("Use one to thirty distinct approved accounts.")
    else:
        if env.get("INCOME_RELEASE_ALLOWED_USERS"):
            raise RuntimeError("Public mode must not reuse the invite list.")
        protection = env.get("INCOME_PUBLIC_AUTH_PROTECTION")
        if protection not in ("rate-limited", "turnstile") or env.get("INCOME_PUBLIC_AUTH_REVIEWED") != "1":
            raise RuntimeError("Public registration requires operator-verified provider abuse controls.")
        rate = env.get("INCOME_PUBLIC_EMAIL_HOURLY_LIMIT", "")
        if rate not in ("1", "2", "3"):
            raise RuntimeError("Confirm a provider-wide hourly email cap within the Free plan budget.")
        if protection == "turnstile" and not re.fullmatch(r"[A-Za-z0-9_-]{10,100}", env.get("EXPO_PUBLIC_TURNSTILE_SITE_KEY", "")):
            raise RuntimeError("Set the Turnstile public site key.")
        if protection == "rate-limited" and env.get("EXPO_PUBLIC_TURNSTILE_SITE_KEY"):
            raise RuntimeError("Select Turnstile protection when supplying its site key.")
    if env.get("INCOME_ACCOUNT_DELETION") != "1":
        raise RuntimeError("Release requires the verified account deletion request workflow.")
    for name in POLICY_FILES:
        content = (static / name).read_text(encoding="utf-8").lower()
        if any(marker in content for marker in DRAFT_MARKERS):
            raise RuntimeError("Release policy files are still drafts; finalize them before enabling enrollment.")
    digest = policy_digest(static)
    if env.get("INCOME_RELEASE_POLICY_DIGEST") != digest:
        raise RuntimeError("Release policy digest must match the operator-reviewed policy files.")
    return InviteRelease(host, users, NOTICE_PREFIX + digest) if mode == "invite-only" else PublicRelease(host, NOTICE_PREFIX + digest, protection)


def load_invite_release(static: Path, env=None) -> InviteRelease:
    release = load_release(static, env)
    if not isinstance(release, InviteRelease):
        raise RuntimeError("Only an explicitly configured invite-only release is supported.")
    return release


def verify_release_auth_settings(release, env=None) -> None:
    """Check public provider settings. CAPTCHA and limits require the separate operator checks."""
    env = os.environ if env is None else env
    url = env.get("SUPABASE_URL", "").rstrip("/")
    key = env.get("SUPABASE_PUBLISHABLE_KEY", "")
    if not re.fullmatch(r"https://[a-z0-9-]+\.supabase\.co", url) or not key.startswith("sb_publishable_"):
        raise RuntimeError("Verify the release Auth configuration.")
    try:
        with urlopen(Request(url + "/auth/v1/settings", headers={"apikey": key}), timeout=5) as response:
            settings = json.loads(response.read(65536))
    except (OSError, ValueError) as exc:
        raise RuntimeError("Unable to verify hosted Auth signup settings.") from exc
    invited = not isinstance(release, PublicRelease)
    if (settings.get("disable_signup") is not invited
            or settings.get("mailer_autoconfirm") is not False
            or settings.get("external", {}).get("anonymous_users") is not False):
        raise RuntimeError("Release Auth signup, verified-email or anonymous settings do not match the configured mode.")
    if not invited:
        if env.get("EXPO_PUBLIC_SUPABASE_URL") != url or env.get("EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY") != key:
            raise RuntimeError("Public API and web authentication must use the same Supabase project.")
        external = settings.get("external", {})
        if external.get("email") is not True or any(value is True for name, value in external.items() if name != "email"):
            raise RuntimeError("Public release currently supports verified email/password only.")


def verify_invite_auth_settings(env=None) -> None:
    verify_release_auth_settings(None, env)
