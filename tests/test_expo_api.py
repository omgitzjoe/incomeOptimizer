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

    def test_gig_payment_keeps_earnings_deposits_cash_and_profit_distinct(self):
        client = create_api().test_client()
        household = client.post("/api/v1/households", json={"name": "Gig breakdown test"}).json["id"]
        root = f"/api/v1/households/{household}"
        person = str(client.post(root + "/people", json={"name": "Sample Courier"}).json["id"])
        period = f"/api/v1/dashboard?start=2026-01-01&end=2026-12-31&household={household}"
        base = {"person": person, "date": "2026-04-03"}
        gig = base | {"category": "gig", "gig_gross": "100", "platform_fee": "10", "note": "Fictional payout"}
        post = lambda path, data: client.post(root + "/records/" + path, json=data)
        for invalid in ({"platform_fee": "101"}, {"platform_fee": "-1"}, {"gig_gross": ""},
                        {"category": "other"}, {"amount": "90"}):
            with self.subTest(invalid=invalid):
                self.assertEqual(post("income", gig | invalid).status_code, 400)
        self.assertEqual(post("income", gig).status_code, 201)
        self.assertEqual(post("expense", base | {"category": "work", "amount": "20", "note": "Fictional supplies"}).status_code, 201)
        self.assertEqual(post("expense", base | {"category": "vehicle", "amount": "30", "note": "Fictional vehicle cost"}).status_code, 201)
        self.assertEqual(post("mileage", base | {"work_miles": "50", "total_miles": "100"}).status_code, 201)

        loaded = create_api().test_client().get(period).json
        row = loaded["rows"][0]
        self.assertEqual((row["gig_gross"], row["gig_fees"], row["gig_deposits"]), ("100.00", "10.00", "90.00"))
        self.assertEqual(row["gig_cash_after_work_costs"], "70.00")
        self.assertEqual(row["actual_vehicle_estimate"], "15.00")
        self.assertEqual(row["gig_profit_estimate"], "55.00")
        self.assertEqual(loaded["gross"], "90.00")
        self.assertEqual((loaded["income"][0]["amount"], loaded["income"][0]["platform_fee"]), ("90.00", "10.00"))

        # Mileage is optional. Cash is still known; business vehicle allocation is not.
        self.assertEqual(post("mileage/remove", base | {"confirm": "yes"}).status_code, 200)
        no_miles = client.get(period).json["rows"][0]
        self.assertEqual(no_miles["gig_cash_after_work_costs"], "70.00")
        self.assertIsNone(no_miles["gig_profit_estimate"])

        # A withheld fee can consume an entire payment, and must not turn a known zero into an unknown.
        self.assertEqual(post("income", gig | {"gig_gross": "5", "platform_fee": "5"}).status_code, 201)
        self.assertEqual(client.get(period).json["rows"][0]["gig_deposits"], "90.00")

        # Do not infer whether older or amount-only records were gross or deposits.
        unclassified = base | {"category": "gig", "amount": "12", "note": "Single amount"}
        self.assertEqual(post("income", unclassified).status_code, 201)
        mixed = client.get(period).json["rows"][0]
        self.assertEqual(mixed["unclassified_gig_count"], 1)
        self.assertEqual(mixed["gig_deposits"], "90.00")
        self.assertIsNone(mixed["gig_cash_after_work_costs"])
        self.assertIsNone(mixed["gig_profit_estimate"])
