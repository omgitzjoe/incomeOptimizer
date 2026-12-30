"""Verify Supabase sessions without a privileged Supabase key."""

import json
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID


class AuthUnavailable(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def verify_user(url, key, authorization, *, require_verified_email=False):
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or len(token) > 4096 or len(token.split(".")) != 3 or not token.isascii() or any(c.isspace() for c in token):
        return None
    request = Request(url + "/auth/v1/user", headers={"apikey": key, "Authorization": authorization})
    try:
        with build_opener(NoRedirect()).open(request, timeout=5) as response:
            user = json.loads(response.read(65536))
        if user.get("is_anonymous"):
            return None
        if require_verified_email and (not isinstance(user.get("email"), str)
                or "@" not in user["email"] or not isinstance(user.get("email_confirmed_at"), str)
                or not user["email_confirmed_at"]):
            return None
        return UUID(user["id"])
    except HTTPError as exc:
        if exc.code in (400, 401, 403):
            return None
        raise AuthUnavailable from exc
    except (URLError, TimeoutError, ValueError, KeyError, TypeError, AttributeError) as exc:
        raise AuthUnavailable from exc
