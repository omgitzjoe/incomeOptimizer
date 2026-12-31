"""Integration checks for a fresh disposable PostgreSQL database named *_web_test.

Load db/schema.sql (no seed), then run:
    python -m unittest discover -s tests -p test_web.py
"""

import os
import unittest

from web_app import create_app


@unittest.skipUnless(os.getenv("PGDATABASE", "").endswith("_web_test"), "requires disposable *_web_test database")
class DashboardTest(unittest.TestCase):
    def test_recordkeeping_flow(self):
        app = create_app()
        client = app.test_client()
        self.assertIn(b"Add a household", client.get("/").data)
        self.assertEqual(client.post("/household", data={"name": "Blocked"}).status_code, 400)
        with client.session_transaction() as session:
            csrf = session["csrf"]

        def post(path, **fields):
            return client.post(path, data={"csrf": csrf, **fields}, follow_redirects=True)

        def view(path="/"):
            return client.get(path)

        self.assertIn(b"UI Test Household", post("/household", name="UI Test Household").data)
        self.assertIn(b"Person added.", post("/household/1/person", name="UI Test Courier").data)
        day = "2026-03-06"
        period = dict(start="2026-01-01", end="2026-12-31", rate="0.50")
        add = "/household/1/add"
        income = dict(kind="income", person="1", date=day, amount="200", category="gig", note="Example payout")
        response = post(add, **period, **income)
        self.assertIn(b"Record saved.", response.data)
        self.assertIn(b"$200.00", response.data)
        response = post(add, **period, kind="expense", person="1", date=day,
                        amount="50", category="vehicle", note="Example fuel")
        self.assertIn(b"Net Income</dt><dd>$200.00", response.data)
        self.assertIn(b"Missing or zero household mileage for this period: $0 vehicle deduction", response.data)
        mileage = dict(kind="mileage", person="1", date=day, work_miles="25", total_miles="50")
        response = post(add, **period, **mileage)
        self.assertIn(b"$175.00", response.data)
        self.assertIn(b"50.00% business", response.data)
        self.assertIn(b"Previous 3 months", response.data)
        self.assertIn(b"Year-to-date monthly average", response.data)
        self.assertIn(b"$187.50", view("/?start=2026-01-01&end=2026-12-31&vehicle_method=mileage&rate=0.5000").data)
        self.assertNotIn(b"Platform fee", response.data)
        self.assertIn(b"already exists", post(add, **period, **mileage).data)
        self.assertIn(b"cannot be greater", post(add, **(mileage | {"work_miles": "99"})).data)

        post("/household", name="Separate Household")
        self.assertNotIn(b"Example payout", view("/?household=2").data)
        self.assertIn(b"in this household", post("/household/2/add", **income).data)
        self.assertIn(b"not found in this household",
                      post("/household/2/remove", kind="income", entry="1", confirm="yes").data)
        self.assertIn(b"Confirm the removal",
                      post("/household/1/remove", kind="income", entry="1").data)
        response = post("/household/1/remove", **period, kind="income", entry="1", confirm="yes")
        self.assertIn(b"Record removed.", response.data)
        self.assertNotIn(b"Example payout", response.data)
        self.assertEqual(view("/?start=2026-12-31&end=2026-01-01").status_code, 400)
        self.assertEqual(client.get("/", headers={"Host": "untrusted.example"}).status_code, 400)
        self.assertEqual(view("/").headers["Cache-Control"], "no-store")
