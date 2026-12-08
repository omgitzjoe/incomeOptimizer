"""Run with a fresh disposable *_expo_test DB loaded with db/schema.sql and db/demo.sql."""

import os
import unittest

from expo_api import create_api


@unittest.skipUnless(os.getenv("PGDATABASE", "").endswith("_expo_test"), "requires disposable *_expo_test database")
class ExpoAPI(unittest.TestCase):
    def test_dashboard_and_record_changes(self):
        client = create_api().test_client()
        url = "/api/v1/dashboard?start=2026-01-01&end=2026-12-31&rate=0.50&household="
        route = "/api/v1/households/1/records/"
        result = client.get(url + "1")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json["gross"], "2505.00")
        self.assertEqual(result.json["rows"][0]["net_gig_estimate"], "615.00")
        self.assertEqual(result.json["rows"][0]["mileage_estimate"], "50.00")
        self.assertNotIn("Demo Outsider", str(result.json))
        self.assertEqual(result.json["mileage"][0]["week_ending"], "2026-01-17")
        self.assertEqual(result.headers["Cache-Control"], "no-store")

        income = dict(person="1", date="2026-02-14", category="gig", amount="20.15", note="Demo add")
        self.assertEqual(client.post(route + "income", json=income, headers={"Origin": "https://elsewhere.test"}).status_code, 403)
        self.assertEqual(client.post(route + "income", data=income).status_code, 415)
        self.assertEqual(client.post(route + "income", json=income | {"person": "5"}).status_code, 400)
        self.assertEqual(client.post(route + "income", json=income).status_code, 201)
        rows = client.get(url + "1").json
        self.assertEqual(rows["gross"], "2525.15")
        entry_id = next(row["id"] for row in rows["income"] if row["note"] == "Demo add")
        self.assertEqual(client.post(route + "income/remove", json={"entry": str(entry_id)}).status_code, 400)
        self.assertEqual(client.post(route + "income/remove", json={"entry": str(entry_id), "confirm": "yes"}).status_code, 200)
        self.assertEqual(client.get(url + "1").json["gross"], "2505.00")

        miles = dict(person="1", date="2026-02-14", work_miles="10", total_miles="20")
        self.assertEqual(client.post(route + "mileage", json=miles).status_code, 201)
        self.assertEqual(client.post(route + "mileage", json=miles).status_code, 409)
        self.assertEqual(client.post(route + "mileage/remove", json=dict(person="1", date="2026-02-14", confirm="yes")).status_code, 200)
        self.assertEqual(client.get(url + "2").json["gross"], "9000.00")

        created = client.post("/api/v1/households", json={"name": "Frontend test"})
        self.assertEqual(created.status_code, 201)
        household = created.json["id"]
        person = client.post(f"/api/v1/households/{household}/people", json={"name": "Demo Tester"})
        self.assertEqual(person.status_code, 201)
        self.assertEqual(client.get(url + str(household)).json["rows"][0]["person_name"], "Demo Tester")
