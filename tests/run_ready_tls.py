"""Real TLS fixture test against the explicitly local CI PostgreSQL service.

No hosted credentials or application data. The CI job generates certificates.
"""
import os
from pathlib import Path
import sys
import unittest
import psycopg
from psycopg.rows import dict_row

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from runtime_role import transport_tls_ready


class ActualTLSFixture(unittest.TestCase):
    def connect(self, **kwargs):
        # Ignore ambient database target configuration and use loopback only.
        return psycopg.connect(
            host="localhost", hostaddr="127.0.0.1", port=5432, dbname="postgres",
            user="postgres", password="fixture-only", row_factory=dict_row,
            gssencmode="disable", connect_timeout=3, **kwargs,
        )

    def test_real_client_and_backend_tls_and_fail_closed(self):
        ca = os.environ["TEST_TLS_CA"]
        with self.connect(sslmode="verify-full", sslrootcert=ca) as conn:
            self.assertIs(conn.pgconn.ssl_in_use, True)
            self.assertTrue(transport_tls_ready(conn))
        with self.connect(sslmode="disable") as conn:
            self.assertIs(conn.pgconn.ssl_in_use, False)
            self.assertFalse(transport_tls_ready(conn))
        with self.assertRaises(psycopg.OperationalError):
            # Wrong CA cannot establish an authenticated TLS connection.
            self.connect(sslmode="verify-full", sslrootcert=os.environ["TEST_TLS_WRONG_CA"])
        with self.assertRaises(psycopg.OperationalError):
            # Explicit host address avoids any DNS/remote contact; hostname
            # validation still compares the certified peer to this wrong host.
            psycopg.connect(host="wrong.example.test", hostaddr="127.0.0.1", port=5432,
                dbname="postgres", user="postgres", password="fixture-only",
                connect_timeout=3, gssencmode="disable", sslmode="verify-full", sslrootcert=ca)


if __name__ == "__main__":
    unittest.main(verbosity=2)
