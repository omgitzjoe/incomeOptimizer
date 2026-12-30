"""Browser security policy for the Expo export.

The export contains a same-origin script and React Native Web's inline styles.
The only cross-origin network access is the configured Supabase Auth API.
External resource links remain navigable without granting them script access.
"""
from urllib.parse import urlsplit


def apply_security_headers(response, request, *, cloud=False, auth_url=None, turnstile=False):
    connect = "'self'"
    if cloud:
        origin = urlsplit(auth_url)
        if (origin.scheme != "https" or not origin.hostname or origin.path
                or origin.username or origin.password or origin.port or origin.query or origin.fragment):
            raise ValueError("Configure an HTTPS authentication origin.")
        connect += f" https://{origin.hostname} wss://{origin.hostname}"
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
    script = "'self'"
    frames = ""
    if turnstile:
        script += " https://challenges.cloudflare.com"
        frames = "frame-src https://challenges.cloudflare.com; "
    native_challenge = turnstile and request.path == "/native-security-check"
    if native_challenge:
        # The token-only frame does not need access to Supabase or ledger endpoints.
        connect = "https://challenges.cloudflare.com"
    form_action = "'none'" if native_challenge else "'self'"
    response.headers["Content-Security-Policy"] = (
        f"default-src 'self'; script-src {script}; style-src 'self' 'unsafe-inline'; {frames}"
        f"connect-src {connect}; img-src 'self' data: blob:; font-src 'self' data:; "
        f"base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action {form_action}"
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
