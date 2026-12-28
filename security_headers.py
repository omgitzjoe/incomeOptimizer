"""Browser security policy for the Expo export.

The export contains a same-origin script and React Native Web's inline styles.
The only cross-origin network access is the configured Supabase Auth API.
External resource links remain navigable without granting them script access.
"""
from urllib.parse import urlsplit


def apply_security_headers(response, request, *, cloud=False, auth_url=None):
    connect = "'self'"
    if cloud:
        origin = urlsplit(auth_url)
        if (origin.scheme != "https" or not origin.hostname or origin.path
                or origin.username or origin.password or origin.port or origin.query or origin.fragment):
            raise ValueError("Configure an HTTPS authentication origin.")
        connect += f" https://{origin.hostname} wss://{origin.hostname}"
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        f"connect-src {connect}; img-src 'self' data: blob:; font-src 'self' data:; "
        "base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'"
    )
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=()"
    if request.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
        # An intermediary that mishandles no-store must still not serve one
        # user's response to another bearer or a signed-out request.
        response.vary.add("Authorization")
    return response
