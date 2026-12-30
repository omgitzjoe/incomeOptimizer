"""Select the exact established ledger role from a separate public login.

The original runtime's RLS policies and integrity triggers depend on
current_user=income_cloud. Public deployments authenticate to a distinct
NOINHERIT login, validate its limited membership, then set the same role for
this transaction only. This isolates credential rotation, not ledger rights.
"""


def transport_tls_ready(conn):
    """Check both app-to-pooler and PostgreSQL backend TLS before role changes.

    The connection must already have been established with verify-full,
    the project's trusted CA, and GSS encryption disabled. The client's
    libpq flag attests to the app-to-pooler socket. Server statistics
    attest to the PostgreSQL connection but can become invisible after
    switching SQL role, so query them before SET LOCAL ROLE. Fail closed
    if either peer's actual TLS status is false or unavailable.
    """
    if getattr(conn.pgconn, "ssl_in_use", False) is not True:
        return False
    ssl = conn.execute("SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()").fetchone()
    return ssl is not None and ssl.get("ssl") is True


def prepare_runtime_role(conn, *, public=False):
    if public:
        result = conn.execute("""
            SELECT session_user = 'income_public'
              AND current_user = 'income_public'
              AND NOT p.rolinherit AND p.rolcanlogin
              AND NOT p.rolsuper AND NOT p.rolcreatedb AND NOT p.rolcreaterole
              AND NOT p.rolreplication AND NOT p.rolbypassrls
              AND NOT c.rolsuper AND NOT c.rolcreatedb AND NOT c.rolcreaterole
              AND NOT c.rolreplication AND NOT c.rolbypassrls
              AND (SELECT count(*) FROM pg_auth_members WHERE member=p.oid)=1
              AND EXISTS (SELECT 1 FROM pg_auth_members m
                          WHERE m.member=p.oid AND m.roleid=c.oid
                            AND NOT m.admin_option AND NOT m.inherit_option AND m.set_option)
              AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=c.oid)
              AND NOT EXISTS (SELECT 1 FROM pg_class WHERE relowner=p.oid)
              AND NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspowner=p.oid)
              AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE proowner=p.oid)
              AS safe
            FROM pg_roles p CROSS JOIN pg_roles c
            WHERE p.rolname='income_public' AND c.rolname='income_cloud'
        """).fetchone()
        if result is None or next(iter(result.values())) is not True:
            return False
        conn.execute("SET LOCAL ROLE income_cloud")
        result = conn.execute("""
            SELECT count(*) = 15 AND bool_and(row_security_active(c.oid)) AS safe
            FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname='income_optimizer' AND c.relkind IN ('r','p')
        """).fetchone()
        if result is None or next(iter(result.values())) is not True:
            return False
    result = conn.execute("""
        SELECT current_user = 'income_cloud' AND count(*) = 6
            AND bool_and(row_security_active(c.oid)) AS safe
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='income_optimizer' AND c.relname IN (
          'households','household_members','people','income_entries','expense_entries','mileage_weeks'
        )
    """).fetchone()
    return result is not None and next(iter(result.values())) is True
