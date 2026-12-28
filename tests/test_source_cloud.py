"""Restricted database-role regression for saved labels and structured reminders."""
import os
import unittest
from uuid import UUID

import psycopg


@unittest.skipUnless(os.getenv("PGDATABASE", "").endswith("_cloud_test"), "requires disposable *_cloud_test database")
class SourceCloud(unittest.TestCase):
    def test_restricted_role_canonicalizes_and_validates_saved_sources(self):
        owner = UUID(int=8713)
        with psycopg.connect() as conn:
            hid = conn.execute("INSERT INTO income_optimizer.households(name,owner_id) VALUES ('Source fixtures',%s) RETURNING id", (owner,)).fetchone()[0]
            pid = conn.execute("INSERT INTO income_optimizer.people(household_id,name) VALUES (%s,'Test member') RETURNING id", (hid,)).fetchone()[0]
            conn.execute("SET LOCAL ROLE income_cloud")
            conn.execute("SELECT set_config('income.user_id',%s,true)", (str(owner),))
            for table,category in (("income_sources","gig"),("expense_tags","vehicle")):
                for name in ("Shared Name","SHARED\u00a0 NAME","Shared\tName"):
                    conn.execute(f"INSERT INTO income_optimizer.{table}(household_id,category,name) VALUES (%s,%s,%s) ON CONFLICT (household_id,category,lower(name)) DO NOTHING", (hid,category,name))
                self.assertEqual(conn.execute(f"SELECT name FROM income_optimizer.{table} WHERE household_id=%s",(hid,)).fetchall(),[("Shared Name",)])
            for kind,category in (("income","gig"),("expense","vehicle")):
                template="""INSERT INTO income_optimizer.entry_reminders(person_id,label,kind,matching_note,cadence,first_due,record_category,rolling) VALUES (%s,'Expected',%s,%s,'weekly','2026-05-10',%s,true)"""
                with self.assertRaises(psycopg.errors.CheckViolation), conn.transaction():
                    conn.execute(template,(pid,kind,"Unknown",category))
                conn.execute(template,(pid,kind,"sHARED\u00a0  Name",category))
            self.assertEqual(conn.execute("SELECT matching_note FROM income_optimizer.entry_reminders WHERE person_id=%s ORDER BY id",(pid,)).fetchall(),[("Shared Name",),("Shared Name",)])
            # Existing protected APKs can still write a legitimate registered
            # label, with the trigger resolving case and whitespace variants.
            conn.execute("INSERT INTO income_optimizer.income_entries(person_id,received_on,kind,amount,source) VALUES (%s,'2026-05-09','gig',10,'Shared   Name')",(pid,))
            conn.execute("INSERT INTO income_optimizer.expense_entries(person_id,paid_on,kind,amount,description,tag) VALUES (%s,'2026-05-09','vehicle',5,'Receipt','shared   NAME')",(pid,))
            self.assertEqual(conn.execute("SELECT source FROM income_optimizer.income_entries WHERE person_id=%s",(pid,)).fetchall(),[("Shared Name",)])
            self.assertEqual(conn.execute("SELECT tag FROM income_optimizer.expense_entries WHERE person_id=%s",(pid,)).fetchall(),[("Shared Name",)])
            conn.rollback()
