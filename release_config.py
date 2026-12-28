"""Fail-closed configuration for a separately hosted, invite-only release.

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


def policy_digest(static: Path) -> str:
    """Bind acknowledgment to exact policy bytes, including deletion instructions."""
    digest = hashlib.sha256()
    for name in POLICY_FILES:
        data = (static / name).read_bytes()
        if not data or len(data) > 262144:
            raise RuntimeError("Invalid release policy file.")
        digest.update(name.encode() + b"\0" + str(len(data)).encode() + b"\0" + data)
    return digest.hexdigest()


def load_invite_release(static: Path, env=None) -> InviteRelease:
    env = os.environ if env is None else env
    if env.get("INCOME_RELEASE_MODE") != "invite-only":
        raise RuntimeError("Only an explicitly configured invite-only release is supported.")
    host = env.get("INCOME_RELEASE_HOST", "")
    if (not re.fullmatch(r"[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?", host)
            or "." not in host or ".." in host or host == env.get("VERCEL_URL")
            or host in {"localhost", "127.0.0.1"}):
        raise RuntimeError("Use a stable, exact HTTPS release hostname, separate from a preview URL.")
    raw = [part.strip() for part in env.get("INCOME_RELEASE_ALLOWED_USERS", "").split(",")]
    try:
        users = frozenset(UUID(part) for part in raw)
    except ValueError as exc:
        raise RuntimeError("Set the approved invite-only account UUIDs.") from exc
    if not 1 <= len(users) <= 30 or len(raw) != len(users) or any(user.int == 0 for user in users):
        raise RuntimeError("Use one to thirty distinct approved accounts.")
    if env.get("INCOME_ACCOUNT_DELETION") != "1":
        raise RuntimeError("Release requires the verified account deletion request workflow.")
    for name in POLICY_FILES:
        content = (static / name).read_text(encoding="utf-8").lower()
        if any(marker in content for marker in DRAFT_MARKERS):
            raise RuntimeError("Release policy files are still drafts; finalize them before enabling enrollment.")
    digest = policy_digest(static)
    if env.get("INCOME_RELEASE_POLICY_DIGEST") != digest:
        raise RuntimeError("Release policy digest must match the operator-reviewed policy files.")
    return InviteRelease(host, users, NOTICE_PREFIX + digest)


def verify_invite_auth_settings(env=None) -> None:
    """Do not expose even an invitation-only deployment while signups are open."""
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
    if (settings.get("disable_signup") is not True
            or settings.get("mailer_autoconfirm") is not False
            or settings.get("external", {}).get("anonymous_users") is not False):
        raise RuntimeError("Invite-only release requires signup disabled, verified email, and anonymous sign-in disabled.")
