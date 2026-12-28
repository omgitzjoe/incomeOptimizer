"""Record operation receipts: transaction, replay, conflict, and race invariants."""
from concurrent.futures import ThreadPoolExecutor
import os
import unittest
from uuid import uuid4
from unittest.mock import patch
from expo_api import create_api
import psycopg


@unittest.skipUnless(os.getenv("PGDATABASE", "").endswith("_expo_test"),
                     "requires disposable Expo test database")
class RecordRequests(unittest.TestCase):
    def setUp(self):
        self.app = create_api()
        self.client = self.app.test_client()
        self.hid = self.client.post("/api/v1/households", json={"name": "Receipt fixture"}).json["id"]
        self.root = f"/api/v1/households/{self.hid}"
        self.pid = str(self.client.post(self.root + "/people", json={"name": "Person"}).json["id"])
        for route, category, name in (("income-sources","gig","Payout"),("expense-tags","work","Supplies")):
            self.assertEqual(self.client.post(self.root+"/"+route,json={"category":category,"name":name}).status_code,201)
        self.income = dict(person=self.pid,date="2026-05-10",category="gig",note="Payout",amount="50")
        self.expense = dict(person=self.pid,date="2026-05-10",category="work",tag="Supplies",note="",amount="12")
        self.mileage = dict(person=self.pid,date="2026-05-10",work_miles="20",total_miles="80")

    def post(self, path, body, token, status):
        response = self.client.post(self.root+"/records/"+path, json=body, headers={"Idempotency-Key":token})
        self.assertEqual(response.status_code,status,response.json)
        return response.json

    def records(self, kind):
        return self.client.get(self.root+f"/history/2026-05?end=2026-05-31&kind={kind}").json["records"]

    def test_same_token_same_income_once_different_token_twice(self):
        self.post("income",self.income,"a",201)
        self.post("income",dict(reversed(list(self.income.items()))),"a",201)
        self.assertEqual(len(self.records("income")),1)
        self.post("income",self.income,"b",201)
        self.assertEqual(len(self.records("income")),2)

    def test_changed_payload_and_action_conflict(self):
        self.post("income",self.income,"shared",201)
        self.post("income",self.income|{"amount":"500"},"shared",409)
        self.post("expense",self.expense,"shared",409)
        self.assertEqual(len(self.records("income")),1)
        self.assertEqual(self.records("expense"),[])

    def test_expense_replay_before_duplicate_prompt_and_confirmed_second_purchase(self):
        self.post("expense",self.expense,"a",201)
        self.post("expense",self.expense,"a",201)
        warning=self.post("expense",self.expense,"b",409)
        self.assertEqual(warning["code"],"POSSIBLE_DUPLICATE_EXPENSE")
        self.post("expense",self.expense|{"confirm_duplicate":"yes"},"c",201)
        self.post("expense",self.expense|{"confirm_duplicate":"yes"},"c",201)
        self.assertEqual(len(self.records("expense")),2)

    def test_mileage_replay_and_update_remove_replays(self):
        self.post("mileage",self.mileage,"a",201)
        self.post("mileage",self.mileage,"a",201)
        self.assertEqual(len(self.records("mileage")),1)
        self.post("income",self.income,"b",201)
        row=self.records("income")[0]
        edit=self.income|{"entry":str(row["id"]),"amount":"75"}
        self.post("income/update",edit,"c",200)
        self.post("income/update",edit,"c",200)
        self.assertEqual(self.records("income")[0]["amount"],"75.00")
        remove={"entry":str(row["id"]),"confirm":"yes"}
        self.post("income/remove",remove,"d",200)
        self.post("income/remove",remove,"d",200)
        self.assertEqual(self.records("income"),[])
        # A late replay of the original add must not resurrect a removed row.
        self.post("income",self.income,"b",201)
        self.assertEqual(self.records("income"),[])

    def test_replay_after_person_archival_does_not_create_a_new_record(self):
        self.post("income",self.income,"original",201)
        self.assertEqual(self.client.post(self.root+f"/people/{self.pid}/archive",json={"confirm":"yes"}).status_code,200)
        self.post("income",self.income,"original",201)
        self.assertEqual(self.client.post(self.root+f"/people/{self.pid}/restore",json={"confirm":"yes"}).status_code,200)
        self.assertEqual(len(self.records("income")),1)

    def test_parallel_replays_commit_exactly_once(self):
        def create(_):
            with self.app.test_client() as client:
                return client.post(self.root+"/records/income",json=self.income,
                                   headers={"Idempotency-Key":"parallel-1"}).status_code
        with ThreadPoolExecutor(max_workers=8) as pool:
            self.assertEqual(list(pool.map(create,range(12))),[201]*12)
        self.assertEqual(len(self.records("income")),1)

    def test_failed_transaction_rolls_back_receipt(self):
        with patch("expo_api.add_record",side_effect=psycopg.OperationalError("fixture")):
            self.post("income",self.income,"retry",503)
        self.assertEqual(self.records("income"),[])
        self.post("income",self.income,"retry",201)
        self.assertEqual(len(self.records("income")),1)

    def test_invalid_key_and_invalid_payload_do_not_consume_receipt(self):
        for key in ("","a b","a"*129):
            self.post("income",self.income,key,400)
        self.post("income",self.income|{"amount":"not valid"},"good",400)
        self.post("income",self.income,"good",201)
        self.assertEqual(len(self.records("income")),1)

    def test_same_token_different_household_allowed(self):
        self.post("income",self.income,"household-key",201)
        hid = self.client.post("/api/v1/households", json={"name":"Second household"}).json["id"]
        root=f"/api/v1/households/{hid}"
        pid=str(self.client.post(root+"/people",json={"name":"Second member"}).json["id"])
        self.client.post(root+"/income-sources",json={"category":"gig","name":"Payout"})
        result=self.client.post(root+"/records/income",json=self.income|{"person":pid},headers={"Idempotency-Key":"household-key"})
        self.assertEqual(result.status_code,201,result.json)


if __name__=="__main__":
    unittest.main()
