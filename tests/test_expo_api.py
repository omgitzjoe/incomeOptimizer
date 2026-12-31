"""Run with a fresh disposable *_expo_test DB loaded with db/schema.sql and db/demo.sql."""

from decimal import Decimal
import os
import unittest

import psycopg

from expo_api import create_api


def fixture_post(client, path, **kwargs):
    """Register fictional record sources before sending the original fixture write."""
    data = kwargs.get("json")
    if isinstance(data, dict) and not kwargs.get("headers") and (
        path.endswith("/records/income") or path.endswith("/records/income/update")
    ) and data.get("category") in ("paycheck", "gig", "other") and data.get("note", "").strip():
        root = path.split("/records/income")[0]
        response = client.post(root + "/income-sources", json={"category": data["category"], "name": data["note"]})
        assert response.status_code in (200, 201), response.json
    if isinstance(data, dict) and not kwargs.get("headers") and (
        path.endswith("/records/expense") or path.endswith("/records/expense/update")
    ) and data.get("category") in ("vehicle", "work"):
        name = (data.get("tag") or data.get("note", "")).strip()
        if name:
            root = path.split("/records/expense")[0]
            response = client.post(root + "/expense-tags", json={"category": data["category"], "name": name})
            assert response.status_code in (200, 201), response.json
            kwargs["json"] = data | {"tag": name}
    return client.post(path, **kwargs)


@unittest.skipUnless(os.getenv("PGDATABASE", "").endswith("_expo_test"), "requires disposable *_expo_test database")
class ExpoAPI(unittest.TestCase):
    def test_weekly_mileage_rollup_and_edits(self):
        with psycopg.connect() as conn:
            household = conn.execute(
                "SELECT id FROM income_optimizer.households WHERE name='Weekly migration fixture'"
            ).fetchone()[0]
        client = create_api().test_client()
        root = f"/api/v1/households/{household}"
        report = f"/api/v1/dashboard?household={household}&start=2026-01-01&end=2026-01-31"
        first, second = [str(row["person_id"]) for row in client.get(report).json["rows"]]
        route = root + "/records/mileage"
        history = root + "/history/2026-01?kind=mileage&end=2026-01-31"
        records = lambda: client.get(history).json["records"]
        rows = records()
        self.assertCountEqual(
            [(str(row["person_id"]), row["week_ending"], row["work_miles"], row["total_miles"]) for row in rows],
            [(first, "2026-01-17", "60.10", "120.30"), (second, "2026-01-17", "7.25", "20.75"),
             (first, "2026-01-10", "0.00", "0.00")],
        )
        self.assertTrue(all("vehicle" not in row for row in rows))
        self.assertTrue(all("vehicle" not in row for row in client.get(report).json["mileage"]))
        basic = dict(person=first, date="2026-01-17", work_miles="45", total_miles="95")
        self.assertEqual(client.post(route, json=basic).status_code, 409)
        self.assertEqual(client.post(route + "/remove", json=basic | {"vehicle": "Pickup", "confirm": "yes"}).status_code, 400)
        self.assertEqual(records(), rows)
        self.assertEqual(client.post(route + "/update", json=basic | {"original_date": basic["date"]}).status_code, 200)
        self.assertEqual(client.get(report).json["rows"][0]["work_miles"], "45.00")
        self.assertEqual(client.post(route + "/remove", json=basic | {"confirm": "yes"}).status_code, 200)
        self.assertTrue(any(str(row["person_id"]) == second for row in records()))
        self.assertEqual(client.post(route, json=basic).status_code, 201)

    def test_weekly_sheet_reconciles_cross_month_weeks_and_raw_entries(self):
        client = create_api().test_client()
        hid = client.post("/api/v1/households", json={"name": "Spreadsheet fixture"}).json["id"]
        path = f"/api/v1/households/{hid}"
        joe = str(client.post(path + "/people", json={"name": "Example driver"}).json["id"])
        second = str(client.post(path + "/people", json={"name": "Second earner"}).json["id"])
        def record(kind, **fields):
            self.assertEqual(fixture_post(client, path + "/records/" + kind, json=fields).status_code, 201)
        record("income", person=joe, date="2026-10-26", category="gig", amount="50.25", note="Gig")
        record("income", person=second, date="2026-11-01", category="paycheck", amount="100", note="Wages")
        record("expense", person=joe, date="2026-10-26", category="vehicle", amount="10", tag="Gas")
        record("expense", person=joe, date="2026-10-30", category="vehicle", amount="-10", tag="Refund")
        record("mileage", person=joe, date="2026-11-01", work_miles="60", total_miles="100")
        sheet = path + "/weekly-sheet?year=2026"
        weekly = client.get(sheet)
        self.assertEqual(weekly.status_code, 200)
        self.assertEqual(len(weekly.json["weeks"]), 1)
        self.assertEqual(weekly.json["weeks"][0], {
            "week": "2026-10-26", "paycheck": "100.00", "gig": "50.25", "other": None,
            "gross": "150.25", "expenses": "0.00", "work_miles": "60.00", "total_miles": "100.00",
        })
        self.assertEqual(client.get(sheet + "&person=" + second).json["weeks"][0]["gross"], "100.00")
        details = client.get(sheet + "&week=2026-10-26&person=" + joe).json
        self.assertEqual(len(details["records"]), 4)
        self.assertEqual(details["records"][-1]["day"], "2026-11-01")
        self.assertIsNone(details["next_offset"])
        self.assertEqual(client.get(sheet + "&week=2026-10-27").status_code, 400)
        self.assertEqual(client.get(sheet + "&person=9223372036854775807").status_code, 400)
        self.assertEqual(client.get(path + "/weekly-sheet?year=2025").json["weeks"], [])
        record("income", person=joe, date="2027-01-01", category="gig", amount="11", note="ISO boundary")
        self.assertEqual(client.get(sheet).json["weeks"][0]["week"], "2026-12-28")
        self.assertEqual(client.get(path + "/weekly-sheet?year=2027").json["weeks"], [])
        record("income", person=joe, date="2026-10-26", category="other", amount="1", note="Page fixture")
        for _ in range(39):
            record("income", person=joe, date="2026-10-26", category="other", amount="1", note="Page fixture")
        url = sheet + "&week=2026-10-26&person=" + joe
        self.assertEqual(client.get(url).json["next_offset"], 40)
        self.assertEqual(len(client.get(url + "&offset=40").json["records"]), 4)

    def test_weekly_sheet_source_breakdown_matches_summary_and_respects_people(self):
        client = create_api().test_client()
        hid = client.post("/api/v1/households", json={"name": "Spreadsheet detail fixture"}).json["id"]
        root = f"/api/v1/households/{hid}"
        first, second, archived = [
            client.post(root + "/people", json={"name": name}).json["id"]
            for name in ("Fixture A", "Fixture B", "Archived fixture")
        ]
        # Simulate legacy imports with spaces, Unicode whitespace, capitalization,
        # descriptions differing from their selected tag, and signed corrections.
        with psycopg.connect() as conn:
            for person, day, kind, amount, source in (
                (first, "2026-10-26", "gig", "50.25", "Example  Delivery"),
                (second, "2026-10-28", "gig", "-50.25", "example delivery"),
                (first, "2026-11-02", "gig", "11", "EXAMPLE\u00a0DELIVERY"),
                (second, "2026-10-29", "paycheck", "50", "Example delivery"),
                (first, "2026-10-26", "other", "25", "Gift"),
                (archived, "2026-10-26", "gig", "9999", "Archived source"),
                (first, "2026-10-19", "gig", "90", "Different week"),
            ):
                conn.execute("INSERT INTO income_optimizer.income_entries(person_id,received_on,kind,amount,source)"
                             " VALUES (%s,%s,%s,%s,%s)", (person, day, kind, amount, source))
            for person, day, kind, amount, tag, description in (
                (first, "2026-10-26", "vehicle", "10", "Fuel", "Receipt A"),
                (second, "2026-10-30", "vehicle", "-10", "fuel", "Receipt B"),
                (first, "2026-11-03", "vehicle", "12", "FUEL", "Receipt C"),
                (second, "2026-10-29", "work", "9", "Fuel", "Distinct category"),
                (first, "2026-10-28", "vehicle", "7", None, "Old  repair"),
                (archived, "2026-10-28", "vehicle", "9999", "Archived tag", "Archived cost"),
            ):
                conn.execute("INSERT INTO income_optimizer.expense_entries(person_id,paid_on,kind,amount,tag,description)"
                             " VALUES (%s,%s,%s,%s,%s,%s)", (person, day, kind, amount, tag, description))
        self.assertEqual(client.post(root + f"/people/{archived}/archive", json={"confirm": "yes"}).status_code, 200)
        url = root + "/weekly-sheet?year=2026"
        result = client.get(url)
        self.assertEqual(result.status_code, 200)
        weeks, breakdown = result.json["weeks"], result.json["breakdown"]
        self.assertEqual(breakdown["totals"], {"income": "176.00", "expense": "28.00"})

        def column(record_type, category, source, subtotal=False):
            return next(c for c in breakdown[record_type] if
                        (c["category"], c["source"], c["subtotal"]) == (category, source, subtotal))

        delivery = column("income", "gig", "example delivery")
        self.assertEqual(delivery["label"], "EXAMPLE DELIVERY")
        self.assertEqual(delivery["total"], "11.00")
        self.assertEqual(delivery["amounts"], {"2026-10-26": "0.00", "2026-11-02": "11.00"})
        self.assertNotIn("2026-10-19", delivery["amounts"])
        self.assertEqual(column("income", "paycheck", "example delivery")["total"], "50.00")
        self.assertEqual(column("income", "gig", None, True)["total"], "101.00")
        self.assertEqual(column("expense", "vehicle", "fuel")["amounts"],
                         {"2026-10-26": "0.00", "2026-11-02": "12.00"})
        self.assertEqual(column("expense", "vehicle", "old repair")["total"], "7.00")
        self.assertEqual(column("expense", "vehicle", None, True)["total"], "19.00")
        self.assertEqual(column("expense", "work", "fuel")["total"], "9.00")
        self.assertNotIn("Archived", str(breakdown))

        # Each type's source columns and subtotals independently reconcile to the
        # exact decimal summary, without counting both sources and subtotals twice.
        for week in weeks:
            for record_type, field in (("income", "gross"), ("expense", "expenses")):
                for subtotal in (False, True):
                    columns = [c for c in breakdown[record_type] if
                               c["subtotal"] == subtotal and week["week"] in c["amounts"]]
                    if week[field] is None:
                        self.assertFalse(columns)
                    else:
                        self.assertEqual(sum(Decimal(c["amounts"][week["week"]]) for c in columns),
                                         Decimal(week[field]))
        filtered = client.get(url + f"&person={second}").json["breakdown"]
        self.assertEqual(filtered["totals"], {"income": "-0.25", "expense": "-1.00"})
        self.assertFalse(any(c["source"] == "old repair" for c in filtered["expense"]))
        self.assertEqual(client.get(url + f"&person={archived}").status_code, 400)
        empty = client.get(root + "/weekly-sheet?year=2025").json
        self.assertEqual(empty["breakdown"], {"income": [], "expense": [],
                                              "totals": {"income": None, "expense": None}})

    def test_printable_month_reconciles_and_drills_into_no_raw_details(self):
        client = create_api().test_client()
        hid = client.post("/api/v1/households", json={"name": "Print summary fixture"}).json["id"]
        root = f"/api/v1/households/{hid}"
        driver = str(client.post(root + "/people", json={"name": "Driver should not print"}).json["id"])
        removed = str(client.post(root + "/people", json={"name": "Archived should not print"}).json["id"])

        def save(kind, person=driver, date="2026-02-10", **fields):
            response = fixture_post(client, root + "/records/" + kind, json=dict(person=person, date=date, **fields))
            self.assertEqual(response.status_code, 201, response.json)

        save("income", category="paycheck", amount="100.25", note="Example employer")
        save("income", category="paycheck", amount="0.75", note="Example employer")
        save("income", category="gig", amount="40", note="Example gig")
        save("income", category="other", amount="25", note="Offsetting entries")
        save("income", category="other", amount="-25", note="Offsetting entries")
        save("income", person=removed, category="gig", amount="999", note="Archived source")
        self.assertEqual(client.post(root + f"/people/{removed}/archive", json={"confirm": "yes"}).status_code, 200)
        save("expense", category="vehicle", amount="30", tag="Fuel", note="Private expense description")
        save("expense", category="work", amount="10", tag="Supplies")
        save("expense", category="work", amount="-2", tag="Supplies")
        save("income", date="2026-02-21", category="gig", amount="70", note="Outside cutoff")
        save("income", date="2026-03-01", category="gig", amount="1000", note="Outside month")
        url = root + "/history/2026-02/summary?end=2026-02-18"

        response = client.get(url)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers.get("Cache-Control"), "no-store")
        incomplete = response.json
        self.assertEqual(Decimal(incomplete["business_expenses"]), Decimal("8.00"))
        self.assertEqual(Decimal(incomplete["net"]), Decimal("133.00"))
        self.assertTrue(incomplete["mileage_missing"])
        self.assertIsNone(incomplete["total_miles"])

        save("mileage", date="2026-02-14", work_miles="40", total_miles="60")
        printed = client.get(url).json
        self.assertFalse(printed["mileage_missing"])
        self.assertEqual((printed["month"], printed["start"], printed["end"], printed["partial"]),
                         ("2026-02", "2026-02-01", "2026-02-18", True))
        self.assertCountEqual([(line["kind"], line["label"], line["amount"]) for line in printed["income"]], [
            ("paycheck", "Example employer", "101.00"), ("gig", "Example gig", "40.00"),
            ("other", "Offsetting entries", "0.00"),
        ])
        self.assertCountEqual([(line["label"], line["amount"]) for line in printed["expenses"]],
                              [("Fuel", "30.00"), ("Supplies", "8.00")])
        self.assertEqual((printed["recorded_expenses"], printed["work_miles"], printed["total_miles"]),
                         ("38.00", "40.00", "60.00"))
        dashboard = client.get(f"/api/v1/dashboard?household={hid}&start=2026-02-01&end=2026-02-18").json
        summary = next(row for row in dashboard["monthly"] if row["month"] == "2026-02")
        for metric, expected in (("gross", "141.00"), ("business_expenses", "28.00"), ("net", "113.00")):
            self.assertEqual(printed[metric], expected)
            self.assertEqual(printed[metric], summary[metric])
        self.assertNotIn("Private expense description", str(printed))
        self.assertNotIn("should not print", str(printed))
        self.assertEqual(client.get(root + "/history/2026-02/summary?end=2026-02-28").json["partial"], False)
        self.assertEqual(client.get(root + "/history/2026-13/summary").status_code, 400)
        self.assertEqual(client.get(root + "/history/2026-03/summary?end=2026-02-18").status_code, 400)
        empty = client.get(root + "/history/2026-01/summary?end=2026-02-18").json
        self.assertEqual(empty["income"], [])
        self.assertEqual(empty["expenses"], [])
        self.assertIsNone(empty["total_miles"])

    def test_possible_duplicate_expenses_are_confirmable_and_scoped(self):
        from concurrent.futures import ThreadPoolExecutor

        client = create_api().test_client()
        household = client.post("/api/v1/households", json={"name": "Duplicate expense fixture"}).json["id"]
        root = f"/api/v1/households/{household}"
        expense = root + "/records/expense"
        p1 = str(client.post(root + "/people", json={"name": "One"}).json["id"])
        p2 = str(client.post(root + "/people", json={"name": "Two"}).json["id"])
        base = dict(person=p1, date="2026-02-12", category="vehicle", amount="11.49", tag="Gas", note="First receipt")
        duplicate = base | {"person": p2, "tag": "  fUeL ", "amount": "11.49", "note": "Second receipt"}
        for category, tag in (("vehicle", "Gas"), ("vehicle", "Fuel"), ("vehicle", "Repairs"), ("work", "Fuel"), ("vehicle", "Gasoline"), ("vehicle", "Test toll plaza")):
            self.assertEqual(client.post(root + "/expense-tags", json={"category": category, "name":tag}).status_code, 201)
        self.assertEqual(client.post(expense, json=base).status_code, 201)
        for item in (duplicate, base, duplicate | {"tag": "gasoline", "note": "Receipt"}):
            warning = client.post(expense, json=item)
            self.assertEqual(warning.status_code, 409)
            self.assertEqual(warning.json["code"], "POSSIBLE_DUPLICATE_EXPENSE")
        recent = lambda: client.get(f"/api/v1/dashboard?household={household}").json["expenses"]
        self.assertEqual(len(recent()), 1)
        self.assertEqual(client.post(expense, json=duplicate | {"confirm_duplicate": "yes"}).status_code, 201)
        self.assertEqual(len(recent()), 2)
        for changes in ({"tag": "Repairs"}, {"category": "work"}, {"date": "2026-02-13"}, {"amount": "7.00"}):
            self.assertEqual(client.post(expense, json=duplicate | changes).status_code, 201)
        separate = next(row for row in recent() if row["amount"] == "7.00")
        edit = duplicate | {"entry": str(separate["id"])}
        warning = client.post(expense + "/update", json=edit)
        self.assertEqual(warning.json["code"], "POSSIBLE_DUPLICATE_EXPENSE")
        self.assertEqual(next(r for r in recent() if r["id"] == separate["id"])["amount"], "7.00")
        self.assertEqual(client.post(expense + "/update", json=edit | {"confirm_duplicate": "yes"}).status_code, 200)
        self.assertEqual(client.post(expense + "/update", json=edit | {"note": "Corrected receipt"}).status_code, 200)

        isolated = base | {"date": "2026-02-19", "tag": "Test toll plaza", "note": "Test toll receipt"}
        # Historical untagged records retain their original descriptions.
        with psycopg.connect() as conn:
            conn.execute("""INSERT INTO income_optimizer.expense_entries(person_id,paid_on,kind,amount,description)
                VALUES (%s,%s,'vehicle',11.49,'Test toll   plaza')""", (p1, isolated["date"]))
        self.assertEqual(client.post(expense, json=isolated | {"person": p2}).status_code, 409)
        self.assertEqual(client.post(root + f"/people/{p1}/archive", json={"confirm": "yes"}).status_code, 200)
        self.assertEqual(client.post(expense, json=isolated | {"person": p2}).status_code, 201)

        # The same expense in another household never triggers this warning.
        self.assertEqual(fixture_post(client, "/api/v1/households/1/records/expense",
            json=isolated | {"person": "1"}).status_code, 201)

        # Two first writes racing through separate database sessions cannot both
        # commit unless someone explicitly confirms the duplicate.
        racing = isolated | {"person": p2, "date": "2026-02-21"}
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = sorted(pool.map(lambda _: create_api().test_client().post(expense, json=racing).status_code, range(2)))
        self.assertEqual(results, [201, 409])

    def test_expense_tags_are_reusable_and_keep_the_original_notes(self):
        client = create_api().test_client()
        root = "/api/v1/households/1"
        tags = root + "/expense-tags"
        post = lambda category, name: client.post(tags, json={"category": category, "name": name})
        self.assertEqual(post("paycheck", "Wrong kind").status_code, 400)
        self.assertEqual(post("vehicle", " ").status_code, 400)
        self.assertEqual(post("vehicle", "  Fixture gas  ").status_code, 201)
        self.assertEqual(post("vehicle", "FIXTURE GAS").json, {"name": "Fixture gas"})
        self.assertEqual(post("work", "Fixture rent").status_code, 201)
        self.assertNotIn("Fixture gas", client.get(tags + "?category=work").json["sources"])
        self.assertIn("Fixture gas", client.get(tags + "?category=vehicle").json["sources"])
        record = dict(person="1", date="2026-01-18", category="vehicle", amount="12.50", tag="Fixture gas")
        expenses = root + "/records/expense"
        self.assertEqual(client.post(expenses, json=record).status_code, 201)
        self.assertEqual(client.post(expenses, json=record | {"tag": ""}).status_code, 400)
        history = root + "/history/2026-01?kind=expense&end=2026-01-31"
        found = next(row for row in client.get(history).json["records"] if row["tag"] == "Fixture gas")
        self.assertEqual(found["note"], "")
        edited = {**record, "entry": str(found["id"]), "tag": "Fixture repair", "note": "Receipt note"}
        self.assertEqual(client.post(expenses + "/update", json=edited).status_code, 400)
        self.assertEqual(post("vehicle", "Fixture repair").status_code, 201)
        self.assertEqual(client.post(expenses + "/update", json=edited | {"tag":"FIXTURE REPAIR"}).status_code, 200)
        row = next(row for row in client.get(history).json["records"] if row["id"] == found["id"])
        self.assertEqual((row["tag"], row["note"], row["amount"]), ("Fixture repair", "Receipt note", "12.50"))
        self.assertEqual(client.post(expenses + "/update", json=edited | {"tag": ""}).status_code, 400)
        self.assertEqual(client.post(expenses + "/update", json=edited | {"tag":"Fixture rent"}).status_code, 400)
        self.assertEqual(client.post(expenses, json=record | {"tag":"Unregistered", "note":"Receipt"}).status_code, 400)
        row = next(row for row in client.get(history).json["records"] if row["id"] == found["id"])
        self.assertEqual(row["tag"], "Fixture repair")
        self.assertEqual(row["note"], "Receipt note")

    def test_expense_source_backfill_and_recurring_rules(self):
        from pathlib import Path
        client = create_api().test_client()
        hid = client.post("/api/v1/households", json={"name":"Expense source migration fixture"}).json["id"]
        root = f"/api/v1/households/{hid}"
        pid = client.post(root + "/people", json={"name":"Fixture payer"}).json["id"]
        tags = root + "/expense-tags"
        self.assertEqual(client.post(tags, json={"category":"vehicle","name":"Gas"}).status_code,201)
        with psycopg.connect() as conn:
            conn.execute("""INSERT INTO income_optimizer.expense_entries(person_id,paid_on,kind,amount,description,tag)
                VALUES (%s,'2026-01-02','vehicle',12.34,'Receipt detail','GAS'),
                       (%s,'2026-01-03','vehicle',34.56,'Another receipt','Repairs'),
                       (%s,'2026-01-04','vehicle',-5.25,'Private legacy description',NULL)""",(pid,pid,pid))
            conn.execute("""INSERT INTO income_optimizer.entry_reminders
                (person_id,label,kind,matching_note,cadence,first_due,record_category)
                VALUES (%s,'Expected service','expense','Service','monthly','2026-01-04','vehicle')""",(pid,))
        history = root + "/history/2026-01?kind=expense&end=2026-01-31"
        before = client.get(history).json
        for _ in range(2):
            with psycopg.connect(autocommit=True) as conn:
                conn.execute(Path("db/expense_source_backfill.sql").read_text())
        self.assertEqual(client.get(history).json,before)
        self.assertCountEqual(client.get(tags+"?category=vehicle").json["sources"],["Gas","Repairs","Service"])
        self.assertEqual(client.get(tags+"?category=work").json["sources"],[])
        rule = dict(person=str(pid),kind="expense",record_category="vehicle",matching_note="Unregistered source",
                    label="Expected payment",cadence="weekly")
        self.assertEqual(client.post(root+"/reminders",json=rule).status_code,400)
        self.assertEqual(client.post(root+"/reminders",json=rule | {"matching_note":"sErViCe"}).status_code,201)
        self.assertTrue(any(r["matching_note"]=="Service" and r["rolling"] for r in client.get(root+"/reminders").json["reminders"]))
        legacy = next(row for row in before["records"] if row["tag"] is None)
        edit = dict(entry=str(legacy["id"]), date=legacy["entry_date"], category="vehicle",amount=legacy["amount"],note=legacy["note"])
        self.assertEqual(client.post(root+"/records/expense/update",json=edit).status_code,400)
        self.assertEqual(client.post(root+"/records/expense/update",json=edit|{"tag":"Gas"}).status_code,200)
        fixed = next(row for row in client.get(history).json["records"] if row["id"]==legacy["id"])
        self.assertEqual((fixed["amount"],fixed["note"],fixed["entry_date"],fixed["tag"]),(legacy["amount"],legacy["note"],legacy["entry_date"],"Gas"))

    def test_saved_income_sources_are_reusable_and_category_scoped(self):
        client = create_api().test_client()
        root = "/api/v1/households/1"
        path = root + "/income-sources"
        post = lambda name, category="paycheck": client.post(path, json={"name": name, "category": category})
        self.assertEqual(post("   ").status_code, 400)
        self.assertEqual(post("Invalid", "expense").status_code, 400)
        self.assertEqual(post("  Fictional payroll  ").status_code, 201)
        self.assertEqual(post("FICTIONAL PAYROLL").json, {"name": "Fictional payroll"})
        self.assertEqual(post("Fictional freelance", "gig").status_code, 201)
        self.assertEqual(post("Fixture rewards", "other").status_code, 201)
        reopened = create_api().test_client()
        for category, source in (("paycheck", "Fictional payroll"), ("gig", "Fictional freelance"), ("other", "Fixture rewards")):
            self.assertIn(source, reopened.get(path + "?category=" + category).json["sources"])
        self.assertNotIn("Fictional payroll", reopened.get(path + "?category=gig").json["sources"])
        row = dict(person="1", date="2026-01-19", amount="2", category="other", note="A one-time gift")
        records = root + "/records/income"
        self.assertEqual(client.post(records, json=row).status_code, 400)
        self.assertNotIn(row["note"], reopened.get(path + "?category=other").json["sources"])
        self.assertEqual(client.post(records, json=row | {"note": "Fictional payroll"}).status_code, 400)
        self.assertEqual(post(row["note"], "other").status_code, 201)
        self.assertEqual(client.post(records, json=row | {"note":"A ONE-TIME GIFT"}).status_code, 201)
        history = root + "/history/2026-01?kind=income&end=2026-01-31"
        item = next(r for r in client.get(history).json["records"] if r["note"] == row["note"])
        edit = row | {"entry":str(item["id"]), "note":"Unregistered"}
        self.assertEqual(client.post(records + "/update", json=edit).status_code, 400)
        self.assertEqual(client.post(records + "/update", json=edit | {"note": "Fictional payroll"}).status_code, 400)
        self.assertEqual(client.post(records + "/update", json=edit | {"note":"fixture REWARDS"}).status_code, 200)
        saved = next(r for r in client.get(history).json["records"] if r["id"] == item["id"])
        self.assertEqual(saved["note"], "Fixture rewards")
        self.assertEqual(saved["entry_date"], row["date"])
        self.assertEqual(saved["amount"], "2.00")

    def test_source_backfill_is_idempotent_and_preserves_historical_records(self):
        from pathlib import Path
        client = create_api().test_client()
        hid = client.post("/api/v1/households", json={"name":"Backfill fixture"}).json["id"]
        root = f"/api/v1/households/{hid}"
        pid = client.post(root + "/people", json={"name":"Fixture earner"}).json["id"]
        self.assertEqual(client.post(root + "/income-sources", json={"category":"gig", "name":"Preferred name"}).status_code, 201)
        # Simulate records stored by an older client, before saved-source enforcement.
        with psycopg.connect() as conn:
            conn.execute("""
                INSERT INTO income_optimizer.income_entries(person_id, received_on, kind, amount, source)
                VALUES (%s, '2026-01-01', 'gig', 123.25, 'PREFERRED NAME'),
                       (%s, '2026-01-02', 'gig', 12.34, 'Historical source')
            """, (pid,pid))
        path = root + "/history/2026-01?kind=income&end=2026-01-31"
        original = client.get(path).json
        for _ in range(2):
            with psycopg.connect(autocommit=True) as conn:
                conn.execute(Path("db/income_source_backfill.sql").read_text())
        self.assertEqual(client.get(path).json, original)
        self.assertCountEqual(client.get(root + "/income-sources?category=gig").json["sources"],
                              ["Preferred name","Historical source"])
        self.assertEqual(client.post(root + "/records/income", json={
            "person":str(pid),"date":"2026-01-03","category":"gig","amount":"1.00","note":"preferred NAME",
        }).status_code, 201)
        self.assertEqual(client.get(path).json["records"][0]["note"], "Preferred name")

    def test_history_months_require_records_and_keep_zero_totals(self):
        from datetime import date
        from unittest.mock import patch
        from ledger_report import time_summary

        client = create_api().test_client()
        household = client.post("/api/v1/households", json={"name": "History fixture"}).json["id"]
        root = f"/api/v1/households/{household}"
        person = client.post(root + "/people", json={"name": "Active record keeper"}).json["id"]
        base = {"person": str(person)}
        for kind, body in (
            ("income", {"date": "2026-01-04", "category": "paycheck", "amount": "10.00", "note": "Credit"}),
            ("income", {"date": "2026-01-05", "category": "paycheck", "amount": "-10.00", "note": "Correction"}),
            ("expense", {"date": "2026-02-05", "category": "work", "amount": "4.00", "note": "Materials"}),
            ("mileage", {"date": "2026-03-05", "work_miles": "0", "total_miles": "0"}),
            ("income", {"date": "2026-04-27", "category": "paycheck", "amount": "10.00", "note": "After cutoff"}),
        ):
            result = fixture_post(client, root + "/records/" + kind, json=base | body)
            self.assertEqual(result.status_code, 201, result.json)

        def summary(conn, household_id, end, rate, *, benefits=None):
            return time_summary(conn, household_id, end, rate, today=date(2026, 4, 15), benefits=benefits)

        dashboard = f"/api/v1/dashboard?household={household}&start=2026-01-01&end=2026-04-15"
        with patch("ledger_records.time_summary", side_effect=summary):
            report = client.get(dashboard).json
            self.assertEqual(report["history_months"], ["2026-01", "2026-02", "2026-03"])
            january = next(row for row in report["monthly"] if row["month"] == "2026-01")
            self.assertEqual(january["gross"], "0.00")
            self.assertEqual(report["ongoing_month"], "2026-04")
            self.assertEqual(client.post(root + f"/people/{person}/archive", json={"confirm": "yes"}).status_code, 200)
            self.assertEqual(client.get(dashboard).json["history_months"], [])

    def test_household_members_can_be_archived_and_restored_without_deleting_records(self):
        from datetime import date, timedelta

        client = create_api().test_client()
        household = client.post("/api/v1/households", json={"name": "Archive fixture"}).json["id"]
        root = f"/api/v1/households/{household}"
        person = client.post(root + "/people", json={"name": "Retain records"}).json["id"]
        today = date.today()
        current = today.isoformat()
        query = f"?household={household}&start={today.replace(day=1)}&end={current}"
        pay = dict(person=str(person), date=current, category="paycheck", amount="100", note="Preserve")
        records = root + "/records/income"
        reminders = root + "/reminders"
        self.assertEqual(fixture_post(client, records, json=pay).status_code, 201)
        self.assertEqual(client.post(reminders, json=dict(person=str(person), label="Weekly",
            kind="expense", cadence="weekly", first_due=(today-timedelta(days=1)).isoformat())).status_code, 201)
        history = root + f"/history/{current[:7]}?kind=income&end={current}"
        self.assertTrue(client.get(history).json["records"])

        action = root + f"/people/{person}/"
        self.assertEqual(client.post(action + "archive", json={}).status_code, 400)
        self.assertEqual(client.post(action + "archive", json={"confirm":"yes"}).status_code, 200)
        data = client.get("/api/v1/dashboard" + query).json
        self.assertEqual(data["rows"], [])
        self.assertEqual(data["income"], [])
        self.assertEqual(data["archived_people"], [{"id":person,"name":"Retain records"}])
        self.assertEqual(client.get(history).json["records"], [])
        self.assertEqual(client.get(reminders).json["reminders"], [])
        self.assertEqual(fixture_post(client, records, json=pay).status_code, 400)
        self.assertEqual(client.post(action + "restore", json={}).status_code, 200)
        self.assertEqual(client.get("/api/v1/dashboard" + query).json["income"][0]["note"], "Preserve")
        self.assertEqual(len(client.get(reminders).json["reminders"]), 1)

    def test_expected_entries_reminder_lifecycle(self):
        from datetime import datetime, timedelta, timezone

        today = datetime.now(timezone.utc).date()
        due = (today - timedelta(days=1)).isoformat()
        client = create_api().test_client()
        household = client.post("/api/v1/households", json={"name": "Reminders fixture"}).json["id"]
        root = f"/api/v1/households/{household}"
        person = str(client.post(root + "/people", json={"name": "Fixture owner"}).json["id"])
        payload = dict(person=person, label="Weekly paycheck", matching_note="Known employer",
                       kind="income", cadence="weekly", first_due=due)
        self.assertEqual(client.post(root + "/reminders", json=payload | {"person":"5"}).status_code, 400)
        self.assertEqual(client.post(root + "/reminders", json=payload | {"cadence":"invalid"}).status_code, 400)
        self.assertEqual(client.post(root + "/reminders", json=payload).status_code, 201)
        rows = lambda: client.get(root + "/reminders").json["reminders"]
        self.assertEqual([(r["status"],r["due"]) for r in rows()], [("overdue",due)])
        pay = dict(person=person, date=due, category="paycheck", amount="100", note="Another employer")
        self.assertEqual(fixture_post(client, root + "/records/income", json=pay).status_code, 201)
        self.assertEqual(rows()[0]["status"], "overdue")
        reminder = rows()[0]["id"]
        self.assertEqual(client.post(f"/api/v1/households/2/reminders/{reminder}/skip", json={"due":due}).status_code, 400)
        self.assertEqual(client.post(f"{root}/reminders/{reminder}/skip", json={"due":today.isoformat()}).status_code, 400)
        self.assertEqual(client.post(f"{root}/reminders/{reminder}/skip", json={"due":due}).status_code, 200)
        self.assertEqual(rows()[0]["status"], "upcoming")
        self.assertEqual(client.post(root + "/reminders", json=payload | {"label":"Matched reminder"}).status_code, 201)
        self.assertEqual(rows()[0]["status"], "overdue")
        self.assertEqual(fixture_post(client, root + "/records/income", json=pay | {"note":"known EMPLOYER"}).status_code, 201)
        self.assertTrue(all(r["status"] == "upcoming" for r in rows()))
        self.assertEqual(client.post(f"{root}/reminders/{reminder}/remove", json={"confirm":"yes"}).status_code, 200)
        self.assertEqual(len(rows()), 1)

    def test_reminder_deadlines_keep_original_monthly_anchor(self):
        from datetime import date
        from entry_reminders import deadline_window

        due = date(2024, 1, 31)
        self.assertEqual(deadline_window(due, "monthly", date(2024, 1, 30)), (None, None, due))
        self.assertEqual(deadline_window(due, "monthly", date(2024, 3, 30)),
                         (date(2024, 2, 29), date(2024, 2, 1), date(2024, 3, 31)))
        self.assertEqual(deadline_window(due, "monthly", date(2024, 3, 31)),
                         (date(2024, 3, 31), date(2024, 3, 1), date(2024, 4, 30)))
        self.assertEqual(deadline_window(due, "biweekly", date(2024, 2, 16)),
                         (date(2024, 2, 14), date(2024, 2, 1), date(2024, 2, 28)))

    def test_document_upload_routes_are_removed(self):
        app = create_api()
        self.assertFalse(any(rule.rule.startswith("/api/v1/documents") for rule in app.url_map.iter_rules()))
        upload = app.test_client().post("/api/v1/documents", json={"sample": "yes"})
        self.assertEqual(upload.status_code, 405)

    def test_accepts_cents_and_fractional_miles_without_a_leading_zero(self):
        client = create_api().test_client()
        root = "/api/v1/households/1/records/"
        basic = {"person": "1", "date": "2026-02-21"}
        for kind, fields in (
            ("income", {"category": "gig", "amount": ".50", "note": "Fractional fixture"}),
            ("expense", {"category": "work", "amount": ".25", "note": "Fractional fixture"}),
            ("mileage", {"work_miles": ".25", "total_miles": ".5"}),
        ):
            with self.subTest(kind=kind):
                self.assertEqual(fixture_post(client, root + kind, json=basic | fields).status_code, 201)
        data = client.get("/api/v1/dashboard?start=2026-02-21&end=2026-02-21&household=1").json
        self.assertEqual((data["gross"], data["business_expenses"], data["net"]), ("0.50", "0.25", "0.25"))
        self.assertEqual(next(row for row in data["mileage"] if row["week_ending"] == basic["date"])["business_use_pct"], "50.00")
        for kind, payload in (
            ("income", {"entry": str(next(row for row in data["income"] if row["note"] == "Fractional fixture")["id"])}),
            ("expense", {"entry": str(next(row for row in data["expenses"] if row["note"] == "Fractional fixture")["id"])}),
            ("mileage", basic),
        ):
            self.assertEqual(fixture_post(client, root + kind + "/remove", json=payload | {"confirm": "yes"}).status_code, 200)

    def test_dashboard_and_record_changes(self):
        client = create_api().test_client()
        url = "/api/v1/dashboard?start=2026-01-01&end=2026-12-31&vehicle_method=mileage&rate=0.50&household="
        route = "/api/v1/households/1/records/"
        result = client.get(url + "1")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json["gross"], "2505.00")
        self.assertEqual(result.json["rows"][0]["net"], "2200.00")
        self.assertEqual(result.json["rows"][0]["vehicle_expenses"], "50.00")
        self.assertNotIn("Demo Outsider", str(result.json))
        self.assertEqual(result.json["mileage"][0]["week_ending"], "2026-01-17")
        self.assertEqual(result.headers["Cache-Control"], "no-store")

        income = dict(person="1", date="2026-02-14", category="gig", amount="20.15", note="Demo add")
        self.assertEqual(fixture_post(client, route + "income", json=income, headers={"Origin": "https://elsewhere.test"}).status_code, 403)
        self.assertEqual(fixture_post(client, route + "income", data=income).status_code, 415)
        self.assertEqual(fixture_post(client, route + "income", json=income | {"person": "5"}).status_code, 400)
        self.assertEqual(fixture_post(client, route + "income", json=income).status_code, 201)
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

    def test_self_employment_reporting_uses_one_vehicle_method(self):
        client = create_api().test_client()
        household = client.post("/api/v1/households", json={"name": "Sample earnings"}).json["id"]
        root = f"/api/v1/households/{household}"
        person = str(client.post(root + "/people", json={"name": "Sample Courier"}).json["id"])
        period = f"/api/v1/dashboard?start=2025-01-01&end=2025-04-30&household={household}"
        base = {"person": person, "date": "2025-04-03"}
        def post(path, data):
            return fixture_post(client, root + "/records/" + path, json=base | data)

        gig = {"category": "gig", "amount": "90", "note": "Fictional payout"}
        self.assertEqual(post("income", gig | {"platform_fee": "10"}).status_code, 400)
        self.assertEqual(post("income", gig).status_code, 201)
        self.assertEqual(post("income", {"category": "paycheck", "amount": "30", "note": "Payroll"}).status_code, 201)
        self.assertEqual(post("expense", {"category": "work", "amount": "20", "note": "Supplies"}).status_code, 201)
        self.assertEqual(post("expense", {"category": "vehicle", "amount": "30", "note": "Fuel"}).status_code, 201)
        self.assertEqual(post("mileage", {"work_miles": "50", "total_miles": "100"}).status_code, 201)

        actual = create_api().test_client().get(period).json
        row = actual["rows"][0]
        self.assertEqual(row["gig_income"], "90.00")
        self.assertEqual(row["business_use_pct"], "50.00")
        self.assertEqual(actual["mileage"][0]["business_use_pct"], "50.00")
        self.assertEqual(row["vehicle_expenses"], "15.00")
        self.assertEqual(row["self_employment_net"], "55.00")
        self.assertEqual((actual["gross"], actual["business_expenses"], actual["net"]), ("120.00", "35.00", "85.00"))
        self.assertEqual(actual["monthly"][-1], {"month": "2025-04", "gross": "120.00", "business_expenses": "35.00", "net": "85.00", "mileage_missing": False})
        self.assertEqual(actual["trailing_average"]["net"], "0.00")
        self.assertEqual(actual["previous_month"]["month"], "2025-03")
        self.assertEqual(float(actual["previous_month"]["net"]), 0)
        self.assertEqual(actual["year_to_date_average"]["gross"], "30.00")
        self.assertEqual(actual["year_to_date_average"]["net"], "21.25")
        self.assertNotIn("platform_fee", actual["income"][0])

        standard = period + "&vehicle_method=mileage&rate="
        for rate in ("0.5", "0.50", "0.500", "0.5251"):
            with self.subTest(rate=rate):
                self.assertEqual(client.get(standard + rate).status_code, 200)
        for rate in ("", "0", "-0.5", "0.12345"):
            self.assertEqual(client.get(standard + rate).status_code, 400)
        self.assertEqual(client.get(standard + ".725").json, client.get(standard + "0.725").json)
        alternate = client.get(standard + "0.5251").json
        self.assertEqual(alternate["rows"][0]["vehicle_expenses"], "26.26")
        self.assertEqual((alternate["business_expenses"], alternate["net"]), ("46.26", "73.74"))
        comparison = client.get(period + "&rate=0.5251").json
        self.assertEqual(comparison["net"], "85.00")
        self.assertEqual(comparison["vehicle_comparison"], alternate["vehicle_comparison"])
        self.assertEqual(comparison["vehicle_comparison"]["actual"]["net"], "85.00")
        self.assertEqual(comparison["vehicle_comparison"]["mileage"]["net"], "73.74")

        self.assertEqual(post("mileage/remove", {"confirm": "yes"}).status_code, 200)
        missing = client.get(period).json
        self.assertEqual(missing["gross"], "120.00")
        self.assertEqual(missing["net"], "100.00")
        self.assertTrue(missing["mileage_missing"])
        self.assertEqual(missing["monthly"][-1]["net"], "100.00")
        self.assertTrue(missing["monthly"][-1]["mileage_missing"])
        self.assertTrue(missing["year_to_date_average"]["mileage_missing"])
        self.assertEqual(missing["year_to_date_average"]["net"], "25.00")


    def test_history_marks_the_ongoing_month_and_looks_across_new_year(self):
        from datetime import date
        from unittest.mock import patch
        from ledger_report import time_summary

        client = create_api().test_client()
        household = client.post("/api/v1/households", json={"name": "Calendar test"}).json["id"]
        root = f"/api/v1/households/{household}"
        person = str(client.post(root + "/people", json={"name": "Calendar Courier"}).json["id"])
        for date_text, amount in (("2024-10-06", "30"), ("2024-11-06", "60"), ("2024-12-06", "90"),
                                  ("2025-01-07", "150"), ("2025-01-21", "999")):
            data = dict(person=person, date=date_text, amount=amount, note="Fictional", category="gig")
            self.assertEqual(fixture_post(client, root + "/records/income", json=data).status_code, 201)

        def in_january(conn, household, end, rate, *, benefits=None):
            return time_summary(conn, household, end, rate, today=date(2025, 1, 9), benefits=benefits)

        with patch("ledger_records.time_summary", side_effect=in_january):
            result = client.get(f"/api/v1/dashboard?start=2025-01-01&end=2025-01-09&household={household}").json
        self.assertEqual(result["previous_month"]["month"], "2024-12")
        self.assertEqual(result["previous_month"]["gross"], "90.00")
        self.assertEqual(result["trailing_average"]["gross"], "60.00")
        self.assertEqual(result["year_to_date_average"]["gross"], "150.00")
        self.assertEqual(result["ongoing_month"], "2025-01")
        self.assertEqual(result["monthly"][-1]["gross"], "150.00")

    def test_edit_and_remove_a_record_older_than_recent_records(self):
        client = create_api().test_client()
        household = client.post("/api/v1/households", json={"name": "Older edits fixture"}).json["id"]
        root = f"/api/v1/households/{household}"
        person = str(client.post(root + "/people", json={"name": "Fixture ledger owner"}).json["id"])
        income = dict(person=person, date="2026-01-01", category="gig", amount="10", note="Old entry")
        self.assertEqual(fixture_post(client, root + "/records/income", json=income).status_code, 201)
        for _ in range(26):
            self.assertEqual(fixture_post(client, root + "/records/income", json=income | {
                "date": "2026-01-02", "note": "Newer entry",
            }).status_code, 201)
        report = f"/api/v1/dashboard?start=2026-01-01&end=2026-02-21&household={household}"
        self.assertNotIn("Old entry", str(client.get(report).json["income"]))
        path = root + "/history/2026-01?end=2026-02-21&kind=income&offset=25"
        rows = client.get(path).json["records"]
        item = next(row for row in rows if row["note"] == "Old entry")
        payload = dict(entry=str(item["id"]), date="2026-02-02", category="other", amount=".75", note="Moved")
        update = root + "/records/income/update"
        self.assertEqual(fixture_post(client, update, json=payload | {"amount": "0"}).status_code, 400)
        self.assertEqual(fixture_post(client, update, json=payload).status_code, 200)
        self.assertNotIn("Old entry", str(client.get(path).json))
        feb = client.get(root + "/history/2026-02?end=2026-02-21&kind=income").json["records"]
        self.assertEqual([(r["id"], r["amount"], r["kind"]) for r in feb], [(item["id"], "0.75", "other")])
        remove = root + "/records/income/remove"
        self.assertEqual(client.post(remove, json={"entry": payload["entry"]}).status_code, 400)
        self.assertEqual(client.post(remove, json={"entry": payload["entry"], "confirm": "yes"}).status_code, 200)
        self.assertEqual(client.get(report).json["gross"], "260.00")

    def test_edit_expenses_and_mileage_atomically(self):
        client = create_api().test_client()
        household = client.post("/api/v1/households", json={"name": "Expense edits fixture"}).json["id"]
        root = f"/api/v1/households/{household}"
        person = str(client.post(root + "/people", json={"name": "Fixture driver"}).json["id"])
        expense = dict(person=person, date="2026-01-03", category="work", amount="20", note="Tools")
        self.assertEqual(fixture_post(client, root + "/records/expense", json=expense).status_code, 201)
        report = f"/api/v1/dashboard?start=2026-01-01&end=2026-02-21&household={household}"
        entry = str(client.get(report).json["expenses"][0]["id"])
        self.assertEqual(client.post(root + "/records/expense/update", json=expense | {
            "entry": entry, "amount": "25.50", "note": "Invoice", "tag": "Tools",
        }).status_code, 200)
        mile = dict(person=person, date="2026-01-03", work_miles="10", total_miles="20")
        for d in ("2026-01-03", "2026-01-10"):
            self.assertEqual(client.post(root + "/records/mileage", json=mile | {"date": d}).status_code, 201)
        update = root + "/records/mileage/update"
        edit = mile | {"original_date": mile["date"], "work_miles": "15"}
        self.assertEqual(client.post(update, json=edit | {"work_miles": "100"}).status_code, 400)
        self.assertEqual(client.post(update, json=edit | {"date": "2026-01-10"}).status_code, 409)
        rows = client.get(report).json["mileage"]
        self.assertEqual([(row["week_ending"], row["work_miles"]) for row in rows],
                         [("2026-01-10", "10.00"), ("2026-01-03", "10.00")])
        self.assertEqual(client.post(update, json=edit | {"date": "2026-01-04"}).status_code, 200)
        data = client.get(report).json
        self.assertEqual(data["business_expenses"], "25.50")
        self.assertEqual([(row["week_ending"], row["business_use_pct"]) for row in data["mileage"]],
                         [("2026-01-10", "50.00"), ("2026-01-04", "75.00")])

    def test_month_details_are_paginated_and_match_partial_month(self):
        client = create_api().test_client()
        household = client.post("/api/v1/households", json={"name": "Synthetic monthly history"}).json["id"]
        root = f"/api/v1/households/{household}"
        person = str(client.post(root + "/people", json={"name": "Sample Month"}).json["id"])
        for d in ["01"] * 26 + ["21"]:
            item = dict(person=person, date="2025-01-" + d, amount="10", note="Fixture", category="gig")
            self.assertEqual(fixture_post(client, root + "/records/income", json=item).status_code, 201)
        path = root + "/history/2025-01?end=2025-01-15&kind=income"
        result = client.get(path)
        self.assertEqual(result.status_code, 200)
        self.assertEqual(len(result.json["records"]), 25)
        self.assertEqual(result.json["next_offset"], 25)
        self.assertTrue(all(row["entry_date"] == "2025-01-01" for row in result.json["records"]))
        second = client.get(path + "&offset=25").json
        self.assertEqual(len(second["records"]), 1)
        self.assertIsNone(second["next_offset"])
        self.assertNotIn(second["records"][0]["id"], [row["id"] for row in result.json["records"]])
        self.assertEqual(client.get(root + "/history/2025-02?end=2025-01-15").status_code, 400)
        self.assertEqual(client.get("/api/v1/households/999999/history/2025-01?end=2025-01-15").status_code, 400)

    def test_medicaid_http_comparison_uses_confirmed_inputs(self):
        client = create_api().test_client()
        request = dict(state="ID", program="adult_expansion", month="2026-11",
                       household_size="4", monthly_income="3795.01")
        url = "/api/v1/benefits/medicaid"
        result = client.post(url, json=request)
        self.assertEqual(result.json["status"], "over_limit")
        self.assertEqual(result.json["amount_over"], "0.01")
        self.assertEqual(result.headers["Cache-Control"], "no-store")
        self.assertEqual(client.post(url, json=request | {"month": "2027-01"}).json["status"], "not_enough_info")
        self.assertFalse(client.get("/api/v1/preview-notice").json["enabled"])

    def test_medicaid_state_reference_includes_non_expansion_coverage(self):
        client = create_api().test_client()
        route = "/api/v1/benefits/medicaid/reference/"
        self.assertEqual(client.get(route + "XX").status_code, 400)
        georgia = client.get(route + "GA").json
        self.assertFalse(georgia["adult_expansion"])
        self.assertIn("Pathways", georgia["adult_note"])
        self.assertEqual(georgia["groups"][2]["metrics"][-1]["value"], "252%")
        hawaii = client.get(route + "HI").json
        self.assertTrue(hawaii["adult_expansion"])
        self.assertEqual(hawaii["groups"][2]["metrics"][-1]["value"], "313%")

    def test_automatic_benefits_uses_prior_month_and_current_to_date(self):
        from datetime import date
        from benefits_snapshot import snapshot
        from ledger_records import connection

        client = create_api().test_client()
        household = client.post("/api/v1/households", json={"name": "Synthetic income check"}).json["id"]
        root = f"/api/v1/households/{household}"
        person = str(client.post(root + "/people", json={"name": "Sample worker"}).json["id"])
        def add(kind, **fields):
            self.assertEqual(fixture_post(client, root + "/records/" + kind, json={"person": person, **fields}).status_code, 201)
        add("income", date="2026-11-08", category="paycheck", amount="2000", note="Fake pay stub")
        add("income", date="2026-11-09", category="gig", amount="2200", note="Fake gigs")
        add("expense", date="2026-11-09", category="vehicle", amount="100", note="Fake vehicle")
        add("expense", date="2026-11-09", category="work", amount="200", note="Fake work cost")
        add("mileage", date="2026-11-14", work_miles="50", total_miles="100")
        add("income", date="2026-12-02", category="paycheck", amount="1500", note="Fake pay stub")
        add("income", date="2026-12-20", category="paycheck", amount="9000", note="Future record")
        with connection() as conn:
            previous, ongoing = snapshot(conn, household, "ID", 4, today=date(2026, 12, 10))
            self.assertEqual((previous["month"], previous["monthly_income"], previous["amount_over"]),
                             ("2026-11", "3950.00", "155.00"))
            self.assertEqual((ongoing["month"], ongoing["monthly_income"], ongoing["amount_below"]),
                             ("2026-12", "1500.00", "2295.00"))
            self.assertTrue(ongoing["ongoing"])
            self.assertEqual(ongoing["as_of"], "2026-12-10")
            washington, _ = snapshot(conn, household, "WA", 4, today=date(2026, 12, 10))
            self.assertEqual((washington["limit_basis"], washington["monthly_limit"]), ("published_state_limit", "3795.00"))
            self.assertIsNone(snapshot(conn, household, "TX", 4, today=date(2026, 12, 10))[0]["monthly_limit"])
            empty, _ = snapshot(conn, household, "ID", 4, today=date(2026, 11, 10))
            self.assertEqual((empty["reason"], empty["monthly_income"]), ("no_income_records", None))
        add("expense", date="2026-12-08", category="vehicle", amount="15", note="Needs mileage")
        with connection() as conn:
            _, missing = snapshot(conn, household, "ID", 4, today=date(2026, 12, 10))
            self.assertEqual(missing["monthly_income"], "1500.00")
            self.assertEqual(missing["status"], "under_limit")
            self.assertTrue(missing["mileage_missing"])
            self.assertEqual(missing["amount_below"], "2295.00")
            self.assertFalse(previous["mileage_missing"])
