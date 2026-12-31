"""Independent synthetic households exercising the Expo API and PostgreSQL."""

from decimal import Decimal
import os
import unittest

import psycopg

from expo_api import create_api


@unittest.skipUnless(os.getenv("PGDATABASE", "").endswith("_expo_test"),
                     "requires disposable *_expo_test database")
class HouseholdRegressions(unittest.TestCase):
    def setUp(self):
        self.client = create_api().test_client()
        self.household = self.request("/households", {"name": self._testMethodName}, 201)["id"]
        self.root = f"/households/{self.household}"

    def request(self, path, payload=None, status=200):
        url = "/api/v1" + path
        response = self.client.get(url) if payload is None else self.client.post(url, json=payload)
        self.assertEqual(response.status_code, status, response.get_json())
        return response.get_json()

    def member(self, name):
        return str(self.request(self.root + "/people", {"name": name}, 201)["id"])

    def record(self, kind, person, on="2024-02-10", *, action="", status=201, **fields):
        defaults = {
            "income": {"category": "gig", "amount": "100", "note": "Contract"},
            "expense": {"category": "work", "amount": "25", "note": "Supplies"},
            "mileage": {"work_miles": "20", "total_miles": "80"},
        }
        payload = defaults[kind] | {"person": person, "date": on} | fields
        if kind == "income" and action != "/remove" and payload.get("category") in ("paycheck", "gig", "other") and payload.get("note", "").strip():
            saved = self.client.post("/api/v1" + self.root + "/income-sources",
                                     json={"category": payload["category"], "name": payload["note"]})
            self.assertIn(saved.status_code, (200, 201), saved.json)
        if kind == "expense" and action != "/remove":
            name = (payload.get("tag") or payload.get("note", "")).strip()
            if name and payload.get("category") in ("vehicle","work"):
                response = self.client.post("/api/v1" + self.root + "/expense-tags",
                    json={"category":payload["category"],"name":name})
                self.assertIn(response.status_code,(200,201),response.json)
                payload["tag"] = name
        return self.request(self.root + f"/records/{kind}" + action, payload, status)

    def report(self, start="2024-02-01", end="2024-02-29", query=""):
        return self.request(f"/dashboard?household={self.household}&start={start}&end={end}{query}")

    def history(self, month="2024-02", end="2024-02-29", query="", status=200):
        return self.request(self.root + f"/history/{month}?end={end}{query}", status=status)

    def test_household_without_members_has_no_records_or_history(self):
        report = self.report()
        self.assertEqual(report["selected"]["id"], self.household)
        for collection in ("rows", "income", "expenses", "mileage", "history_months"):
            self.assertEqual(report[collection], [])
        self.assertEqual(Decimal(report["net"]), 0)

    def test_repeated_dashboard_reads_reconcile_each_committed_write(self):
        person = self.member("Refresh fixture")
        day = "2024-02-10"
        recent = self.root + "/recent-source-weeks?as_of=2024-02-18&kind="

        def assert_totals(gross, expense, net):
            # Identical GET URL must show the latest committed data, not a cached response.
            response = self.client.get(f"/api/v1/dashboard?household={self.household}&start=2024-02-01&end=2024-02-29")
            self.assertEqual(response.headers.get("Cache-Control"), "no-store")
            totals = response.json
            self.assertEqual(tuple(Decimal(totals[k]) for k in ("gross", "business_expenses", "net")), tuple(map(Decimal, (gross, expense, net))))
            month = next(row for row in totals["monthly"] if row["month"] == "2024-02")
            self.assertEqual(tuple(Decimal(month[k]) for k in ("gross", "business_expenses", "net")), tuple(map(Decimal, (gross, expense, net))))
            sheet = self.request(self.root + "/weekly-sheet?year=2024")["weeks"]
            self.assertEqual(sum(Decimal(row["gross"] or 0) for row in sheet), Decimal(gross))
            self.assertEqual(sum(Decimal(row["expenses"] or 0) for row in sheet), Decimal(expense))

        self.record("income", person, day, category="gig", amount="100.25", note="Payout")
        assert_totals("100.25", "0.00", "100.25")
        self.record("expense", person, day, amount="10.50", tag="Supplies")
        assert_totals("100.25", "10.50", "89.75")
        self.assertEqual(self.request(recent + "expense")["groups"][0]["total"], "10.50")
        self.record("income", person, day, category="gig", amount="25.25", note="Payout")
        assert_totals("125.50", "10.50", "115.00")
        self.assertEqual(self.request(recent + "income")["groups"][0]["total"], "125.50")
        entry = next(row for row in self.history()["records"] if row["amount"] == "25.25")
        self.record("income", person, day, action="/update", status=200, entry=str(entry["id"]),
                    category="gig", amount="50.25", note="Payout")
        assert_totals("150.50", "10.50", "140.00")
        self.record("income", person, day, action="/remove", status=200, entry=str(entry["id"]), confirm="yes")
        assert_totals("100.25", "10.50", "89.75")
        self.assertEqual(self.request(recent + "income")["groups"][0]["total"], "100.25")

    def test_leap_day_is_inclusive_and_neighboring_months_are_excluded(self):
        person = self.member("Leap year payroll")
        for on, amount in (("2024-01-31", "700"), ("2024-02-01", "1.25"),
                           ("2024-02-29", "99.75"), ("2024-03-01", "800")):
            self.record("income", person, on, category="paycheck", amount=amount)
        self.assertEqual(self.report()["gross"], "101.00")
        self.assertEqual([r["entry_date"] for r in self.history()["records"]], ["2024-02-29", "2024-02-01"])

    def test_invalid_non_leap_day_leaves_existing_payment_intact(self):
        person = self.member("Calendar validation")
        self.record("income", person, "2023-02-28", amount="16.10")
        self.record("income", person, "2023-02-29", status=400)
        self.assertEqual(self.report("2023-02-01", "2023-03-01")["gross"], "16.10")

    def test_signed_income_correction_stays_in_original_category(self):
        person = self.member("Research participant")
        self.record("income", person, category="other", amount="37.60", note="Study")
        self.record("income", person, category="other", amount="-4.35", note="Study adjustment")
        row = self.report()["rows"][0]
        self.assertEqual((row["other_income"], row["gross"]), ("33.25", "33.25"))
        self.assertEqual(Decimal(row["self_employment_net"]), 0)

    def test_expense_refund_can_make_net_exceed_gross(self):
        person = self.member("Returned equipment")
        self.record("income", person, category="paycheck", amount="265")
        self.record("expense", person, amount="-17.35", note="Refund from a prior month")
        report = self.report()
        self.assertEqual((report["gross"], report["business_expenses"], report["net"]),
                         ("265.00", "-17.35", "282.35"))

    def test_business_loss_is_preserved_without_household_income(self):
        person = self.member("Pre-revenue contractor")
        self.record("expense", person, amount="73.41", tag="Licenses", note="")
        report = self.report()
        self.assertEqual((report["net"], report["rows"][0]["self_employment_net"]), ("-73.41", "-73.41"))

    def test_invalid_money_formats_and_zero_leave_ledger_unchanged(self):
        person = self.member("Amounts at validation boundaries")
        self.record("income", person, amount="0.01")
        for amount in ("0", "0.001", "1e3", "NaN", "1,000.00"):
            with self.subTest(amount=amount):
                self.record("income", person, amount=amount, status=400)
        self.assertEqual([r["amount"] for r in self.history()["records"]], ["0.01"])

    def test_shared_household_mileage_covers_vehicle_cost_logged_by_another_member(self):
        driver = self.member("Driver")
        purchaser = self.member("Vehicle bill payer")
        self.record("mileage", driver, work_miles="77", total_miles="110")
        self.record("expense", purchaser, category="vehicle", amount="55", tag="Insurance")
        report = self.report()
        self.assertEqual(report["net"], "-38.50")
        self.assertEqual(report["rows"][1]["vehicle_expenses"], "38.50")
        self.assertFalse(report["mileage_missing"])
        self.assertFalse(report["rows"][1]["mileage_missing"])
        self.assertFalse(report["rows"][0]["mileage_missing"])
        self.assertEqual(report["rows"][0]["business_use_pct"], "70.00")
        self.assertEqual(report["household_business_use_pct"], "70.00")
        self.assertEqual((report["household_work_miles"],report["household_total_miles"]), ("77.00","110.00"))
        standard = self.report(query="&vehicle_method=mileage&rate=.76")
        self.assertEqual([row["vehicle_expenses"] for row in standard["rows"]], ["58.52", "0.00"])
        self.assertEqual(standard["business_expenses"], "58.52")
        self.assertFalse(standard["mileage_missing"])

    def test_zero_miles_use_zero_deduction_with_warning(self):
        person = self.member("Parked vehicle")
        self.record("mileage", person, work_miles="0", total_miles="0")
        self.record("expense", person, category="vehicle", amount="51", tag="Registration")
        report = self.report(query="&vehicle_method=mileage&rate=.725")
        self.assertIsNone(report["mileage"][0]["business_use_pct"])
        self.assertEqual(report["vehicle_comparison"]["actual"]["net"], "0.00")
        self.assertEqual(report["net"], "0.00")
        self.assertTrue(report["mileage_missing"])
        self.assertTrue(report["vehicle_comparison"]["actual"]["mileage_missing"])
        self.assertTrue(report["vehicle_comparison"]["mileage"]["mileage_missing"])

    def test_positive_personal_miles_allow_zero_business_deduction(self):
        person = self.member("Personal miles only")
        self.record("mileage", person, work_miles="0", total_miles="149")
        self.record("expense", person, category="vehicle", amount="91.04", tag="Repairs")
        report = self.report(query="&rate=.725")
        self.assertEqual(report["mileage"][0]["business_use_pct"], "0.00")
        for method in ("actual", "mileage"):
            self.assertEqual(report["vehicle_comparison"][method]["vehicle_expenses"], "0.00")

    def test_shared_mileage_applies_household_ratio_to_all_recorded_vehicle_costs(self):
        wage = self.member("Paycheck only")
        untracked = self.member("Gig without mileage")
        tracked = self.member("Gig with mileage")
        self.record("income", wage, category="paycheck", amount="300")
        self.record("income", untracked, amount="400")
        self.record("expense", untracked, category="vehicle", amount="100", tag="Gas")
        self.record("expense", untracked, category="work", amount="25", tag="Supplies")
        self.record("income", tracked, amount="300")
        self.record("expense", tracked, category="vehicle", amount="100", tag="Repairs")
        self.record("mileage", tracked, work_miles="50", total_miles="100")
        report = self.report(query="&rate=.76")
        self.assertEqual((report["gross"], report["business_expenses"], report["net"]), ("1000.00", "125.00", "875.00"))
        self.assertEqual(report["vehicle_comparison"]["mileage"]["net"], "937.00")
        self.assertEqual([r["mileage_missing"] for r in report["rows"]], [False, False, False])
        self.assertFalse(report["year_to_date_average"]["mileage_missing"])
        month = self.request(self.root + "/history/2024-02/summary?end=2024-02-29")
        self.assertEqual(month["net"], "875.00")
        self.assertFalse(month["mileage_missing"])
        self.record("mileage", untracked, work_miles="25", total_miles="100")
        refreshed = self.report(query="&rate=.76")
        self.assertEqual(refreshed["net"], "900.00")
        self.assertEqual(refreshed["household_business_use_pct"], "37.50")
        self.assertFalse(refreshed["mileage_missing"])

    def test_missing_mileage_names_only_the_uncovered_months_and_ignores_other_households(self):
        driver = self.member("Mileage reporter")
        recipient = self.member("Work income")
        self.record("income", recipient, "2024-01-10", amount="100")
        self.record("income", recipient, "2024-02-10", amount="100")
        self.record("mileage", driver, "2024-02-10", work_miles="20", total_miles="40")
        # An unrelated household's positive January mileage must not cover this one.
        other_household = self.request("/households", {"name":"Other isolated household"}, 201)["id"]
        other_root = f"/households/{other_household}"
        other_driver = self.request(other_root + "/people", {"name":"Other driver"}, 201)["id"]
        self.request(other_root + "/records/mileage", {"person":str(other_driver), "date":"2024-01-10", "work_miles":"10", "total_miles":"20"}, 201)
        annual = self.report("2024-01-01", "2024-02-29")
        self.assertFalse(annual["mileage_missing"])
        self.assertEqual(annual["year_to_date_average"]["mileage_missing_months"], ["2024-01"])
        self.assertTrue(annual["previous_month"]["mileage_missing"])
        self.assertFalse(annual["monthly"][-1]["mileage_missing"])
        self.assertTrue(self.report("2024-01-01", "2024-01-31")["mileage_missing"])
        # Archiving the person who logged the mileage must not cover a household.
        self.request(self.root + f"/people/{driver}/archive", {"confirm":"yes"})
        self.assertTrue(self.report()["mileage_missing"])
        # The underlying mileage record was not removed and covers the period when restored.
        self.request(self.root + f"/people/{driver}/restore", {"confirm":"yes"})
        self.assertFalse(self.report()["mileage_missing"])

    def test_shared_household_mileage_clears_month_specific_medicaid_warning(self):
        from datetime import date
        from benefits_snapshot import snapshot
        from ledger_records import connection

        driver = self.member("Driver who logs combined miles")
        worker = self.member("Member who logs gig and vehicle expense")
        self.record("income", worker, "2026-11-10", amount="800")
        self.record("income", worker, "2026-12-10", amount="800")
        self.record("expense", worker, "2026-12-10", category="vehicle", amount="100", tag="Fuel")
        with connection() as conn:
            previous, current = snapshot(conn, self.household, "ID", 2, today=date(2026,12,20))
            self.assertTrue(previous["mileage_missing"])
            self.assertTrue(current["mileage_missing"])
            self.assertEqual(current["monthly_income"], "800.00")
        self.record("mileage", driver, "2026-12-12", work_miles="40", total_miles="100")
        with connection() as conn:
            previous, current = snapshot(conn, self.household, "ID", 2, today=date(2026,12,20))
            self.assertTrue(previous["mileage_missing"])
            self.assertFalse(current["mileage_missing"])
            self.assertEqual(current["monthly_income"], "760.00")

    def test_paychecks_without_mileage_do_not_warn_and_gig_income_does(self):
        person = self.member("No mileage tracker")
        self.record("income", person, category="paycheck", amount="500")
        self.assertFalse(self.report()["mileage_missing"])
        self.record("income", person, category="gig", amount="100")
        report = self.report()
        self.assertEqual((report["net"], report["business_expenses"]), ("600.00", "0.00"))
        self.assertTrue(report["mileage_missing"])

    def test_actual_cost_uses_weighted_miles_across_weeks(self):
        person = self.member("Uneven work weeks")
        self.record("mileage", person, "2024-02-03", work_miles="10", total_miles="10")
        self.record("mileage", person, "2024-02-10", work_miles="0", total_miles="90")
        self.record("expense", person, category="vehicle", amount="123.45", tag="Maintenance")
        report = self.report(query="&rate=.725")
        self.assertEqual(report["rows"][0]["business_use_pct"], "10.00")
        self.assertEqual(report["vehicle_comparison"]["actual"]["vehicle_expenses"], "12.35")
        self.assertEqual(report["vehicle_comparison"]["mileage"]["vehicle_expenses"], "7.25")

    def test_mileage_rate_rounds_half_cent_per_person_before_totaling(self):
        first = self.member("Short route A")
        second = self.member("Short route B")
        self.record("mileage", first, work_miles="1", total_miles="3")
        self.record("mileage", second, work_miles="1", total_miles="4")
        report = self.report(query="&vehicle_method=mileage&rate=.725")
        self.assertEqual([r["vehicle_expenses"] for r in report["rows"]], ["0.73", "0.73"])
        self.assertEqual(report["business_expenses"], "1.46")

    def test_full_business_use_applies_vehicle_refund_in_actual_method_only(self):
        person = self.member("Business-only trip")
        self.record("mileage", person, work_miles="52", total_miles="52")
        self.record("expense", person, category="vehicle", amount="-18.72", tag="Fuel")
        report = self.report(query="&rate=.70")
        self.assertEqual(report["vehicle_comparison"]["actual"]["vehicle_expenses"], "-18.72")
        self.assertEqual(report["vehicle_comparison"]["mileage"]["vehicle_expenses"], "36.40")

    def test_old_mileage_client_cannot_overwrite_combined_total(self):
        person = self.member("Driver with stale client")
        self.record("mileage", person, work_miles="62.75", total_miles="92.50")
        self.record("mileage", person, action="/update", status=400,
                    original_date="2024-02-10", original_vehicle="Van",
                    work_miles="12", total_miles="25")
        self.assertEqual(self.history(query="&kind=mileage")["records"][0]["work_miles"], "62.75")

    def test_mileage_edit_can_move_across_month_with_another_driver_on_destination(self):
        first = self.member("Moving weekly total")
        second = self.member("Other driver")
        self.record("mileage", first, work_miles="15", total_miles="66")
        self.record("mileage", second, "2024-03-02", work_miles="41", total_miles="43")
        self.record("mileage", first, "2024-03-02", action="/update", status=200,
                    original_date="2024-02-10", work_miles="18", total_miles="63")
        self.assertEqual(self.report(end="2024-03-31")["history_months"], ["2024-03"])
        march = self.history("2024-03", "2024-03-31", "&kind=mileage")["records"]
        self.assertEqual([(r["person_id"], r["work_miles"]) for r in march],
                         [(int(first), "18.00"), (int(second), "41.00")])

    def test_duplicate_mileage_dates_in_same_iso_week(self):
        first = self.member("First driver")
        second = self.member("Second driver")
        # Monday and Sunday are the same spreadsheet week, even across a month.
        self.record("mileage", first, "2024-01-29", work_miles="10", total_miles="20")
        self.record("mileage", first, "2024-02-04", status=409)
        self.record("mileage", second, "2024-02-04", work_miles="15", total_miles="30")
        self.record("mileage", first, "2024-02-05", work_miles="20", total_miles="40")
        # Moving the later record into an already occupied week is rejected.
        self.record("mileage", first, "2024-02-03", action="/update", status=409,
                    original_date="2024-02-05")
        # Moving within its own week remains possible.
        self.record("mileage", first, "2024-02-07", action="/update", status=200,
                    original_date="2024-02-05", work_miles="20", total_miles="40")
        rows = self.report("2024-01-29", "2024-02-11")["mileage"]
        self.assertCountEqual([(r["person_id"], r["week_ending"], r["work_miles"]) for r in rows],
                              [(int(first), "2024-01-29", "10.00"),
                               (int(first), "2024-02-07", "20.00"),
                               (int(second), "2024-02-04", "15.00")])

    def test_existing_overlapping_mileage_records_can_be_corrected(self):
        person = self.member("Historical driver")
        # Simulate pre-fix rows; never silently delete or combine them.
        with psycopg.connect() as conn:
            conn.execute("""INSERT INTO income_optimizer.mileage_weeks
                (person_id, week_ending, work_miles, total_miles)
                VALUES (%s, '2024-02-05', 10, 20), (%s, '2024-02-11', 20, 40)""",
                (person, person))
        self.record("mileage", person, "2024-02-05", action="/update", status=200,
                    original_date="2024-02-05", work_miles="11", total_miles="22")
        self.record("mileage", person, "2024-02-11", action="/remove", status=200, confirm="yes")
        self.assertEqual(self.history(query="&kind=mileage")["records"][0]["work_miles"], "11.00")

    def test_simultaneous_mileage_adds_for_one_week(self):
        from concurrent.futures import ThreadPoolExecutor
        person = self.member("Concurrent driver")
        def save(on):
            return create_api().test_client().post("/api/v1" + self.root + "/records/mileage",
                json=dict(person=person, date=on, work_miles="10", total_miles="20")).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertCountEqual(list(pool.map(save, ["2024-02-05", "2024-02-11"])), [201, 409])
        self.assertEqual(len(self.history(query="&kind=mileage")["records"]), 1)

    def test_mileage_capacity_and_maximum_rejection(self):
        person = self.member("Large weekly import")
        self.record("mileage", person, work_miles="10000000000.25", total_miles="999999999999.99")
        self.record("mileage", person, "2024-02-17", total_miles="1000000000000", status=400)
        mileage = self.history(query="&kind=mileage")["records"]
        self.assertEqual([r["total_miles"] for r in mileage], ["999999999999.99"])

    def test_duplicate_fuel_alias_matches_legacy_untagged_refund(self):
        first = self.member("Recorded refund")
        second = self.member("Saw the same refund")
        with psycopg.connect() as conn:
            conn.execute("""INSERT INTO income_optimizer.expense_entries(person_id,paid_on,kind,amount,description)
                VALUES (%s,'2024-02-10','vehicle',-7.62,'Gasoline')""",(first,))
        warning = self.record("expense", second, category="vehicle", amount="-7.62",
                              tag=" FUEL ", note="Card credit", status=409)
        self.assertEqual(warning["code"], "POSSIBLE_DUPLICATE_EXPENSE")
        self.assertEqual([r["amount"] for r in self.history(query="&kind=expense")["records"]], ["-7.62"])

    def test_explicit_distinct_tags_allow_identical_receipt_descriptions(self):
        person = self.member("Two purchases at one shop")
        for tag in ("Oil change", "Wiper blades"):
            self.record("expense", person, category="vehicle", amount="29.99", tag=tag, note="Auto shop")
        self.assertCountEqual([r["tag"] for r in self.history(query="&kind=expense")["records"]],
                              ["Oil change", "Wiper blades"])

    def test_duplicate_warning_can_be_confirmed_on_date_correction(self):
        person = self.member("Corrected payment dates")
        first = dict(category="work", amount="12.88", tag="Rent", note="Shared studio")
        self.record("expense", person, "2024-02-09", **first)
        self.record("expense", person, "2024-02-10", **first)
        rows = self.history(query="&kind=expense")["records"]
        correction = first | {"entry": str(rows[0]["id"])}
        warning = self.record("expense", person, "2024-02-09", action="/update", status=409, **correction)
        self.assertEqual(warning["code"], "POSSIBLE_DUPLICATE_EXPENSE")
        self.assertEqual(self.history(query="&kind=expense")["records"], rows)
        self.record("expense", person, "2024-02-09", action="/update", status=200,
                    confirm_duplicate="yes", **correction)
        self.assertEqual([r["entry_date"] for r in self.history(query="&kind=expense")["records"]],
                         ["2024-02-09", "2024-02-09"])

    def test_expense_edit_requires_saved_source_in_new_category(self):
        person = self.member("Editing an older expense")
        self.record("expense", person, amount="62.25", tag="Insurance")
        entry = str(self.report()["expenses"][0]["id"])
        fields = dict(entry=entry,date="2024-02-10",category="work",amount="58",note="Optional receipt")
        path = self.root + "/records/expense/update"
        self.request(path, fields, 400)
        self.request(path, fields | {"tag":"Insurance"}, 200)
        self.assertEqual(self.report()["expenses"][0]["tag"], "Insurance")
        self.request(path, fields | {"category":"vehicle","tag":"Insurance"}, 400)
        self.request(self.root+"/expense-tags",{"category":"vehicle","name":"Insurance"},201)
        self.request(path, fields | {"category":"vehicle","tag":"Insurance"}, 200)
        updated = self.report()["expenses"][0]
        self.assertEqual((updated["tag"],updated["kind"],updated["amount"]),("Insurance","vehicle","58.00"))

    def test_same_day_history_pagination_has_no_missing_or_repeated_receipts(self):
        person = self.member("High-volume receipt day")
        for number in range(26):
            self.record("expense", person, amount=f"{number + 1}.01", note=f"Receipt {number}")
        page = self.history(query="&kind=expense")
        self.assertEqual(page["next_offset"], 25)
        tail = self.history(query="&kind=expense&offset=25")
        self.assertIsNone(tail["next_offset"])
        self.assertEqual([r["note"] for r in page["records"] + tail["records"]],
                         [f"Receipt {n}" for n in reversed(range(26))])
        self.assertEqual(self.report()["business_expenses"], "351.26")

    def test_period_ending_before_month_end_hides_later_records_in_all_history_types(self):
        person = self.member("Mid-month cutoff")
        for kind in ("income", "expense", "mileage"):
            self.record(kind, person, "2024-02-03")
            self.record(kind, person, "2024-02-17")
            self.assertEqual(len(self.history(end="2024-02-10", query=f"&kind={kind}")["records"]), 1)
        self.assertEqual(self.report(end="2024-02-10")["net"], "75.00")
        self.history("2024-03", end="2024-02-10", status=400)

    def test_archiving_one_driver_keeps_other_drivers_history(self):
        first = self.member("Archived driver")
        second = self.member("Active driver")
        self.record("mileage", first, work_miles="7")
        self.record("income", first, amount="15")
        self.record("mileage", second, work_miles="34")
        self.record("income", second, amount="181")
        path = self.root + f"/people/{first}"
        self.request(path + "/archive", {"confirm": "yes"})
        self.assertEqual(self.report()["gross"], "181.00")
        self.assertEqual([r["person_id"] for r in self.history(query="&kind=mileage")["records"]], [int(second)])
        self.request(path + "/restore", {})
        self.assertEqual(self.report()["gross"], "196.00")
        self.assertEqual(len(self.history(query="&kind=mileage")["records"]), 2)

    def test_households_with_identical_member_and_tag_names_remain_independent(self):
        person = self.member("Alex")
        other = self.request("/households", {"name": "Matching names"}, 201)["id"]
        other_root = f"/households/{other}"
        other_person = self.request(other_root + "/people", {"name": "Alex"}, 201)["id"]
        receipt = dict(date="2024-02-10", category="work", amount="18.25", tag="Rent", note="Studio")
        self.request(self.root + "/expense-tags", {"category":"work","name":"Rent"},201)
        self.request(self.root + "/records/expense", receipt | {"person": person}, 201)
        self.request(other_root + "/records/expense", receipt | {"person": str(other_person)}, 400)
        self.request(other_root + "/expense-tags", {"category":"work","name":"Rent"},201)
        self.request(other_root + "/records/expense", receipt | {"person": str(other_person)}, 201)
        entry = self.report()["expenses"][0]["id"]
        self.request(other_root + "/records/expense/remove", {"entry": str(entry), "confirm": "yes"}, 400)
        self.assertEqual(len(self.report()["expenses"]), 1)
        self.assertEqual(len(self.request(other_root + "/history/2024-02?end=2024-02-29&kind=expense")["records"]), 1)

    def test_sunday_check_advances_and_ignores_an_out_of_order_replay(self):
        person = self.member("Biweekly payroll")
        self.request(self.root + "/reminders", {
            "person": person, "label": "Studio payroll", "kind": "income",
            "cadence": "biweekly", "first_due": "2024-02-03", "matching_note": "Studio",
        }, 201)

        def check(conn, on):
            conn.execute("SELECT income_optimizer.run_sunday_reminder_check(%s)", (on,))
            return conn.execute("""
                SELECT checked_for::text, missing_count FROM income_optimizer.reminder_sunday_checks
                WHERE household_id = %s
            """, (self.household,)).fetchone()

        # The job reads committed ledger records. Roll back its snapshots
        # so it cannot change the state of any other household tests.
        self.record("income", person, "2024-02-17", category="paycheck", amount="650", note="Studio")
        with psycopg.connect() as conn:
            self.assertEqual(check(conn, "2024-02-04"), ("2024-02-04", 1))
            self.assertEqual(check(conn, "2024-02-18"), ("2024-02-18", 0))
            self.assertEqual(check(conn, "2024-02-04"), ("2024-02-18", 0))
            conn.rollback()


    def test_structured_expected_entries_use_category_and_tag_or_untagged_description(self):
        from datetime import datetime, timedelta, timezone
        from psycopg.rows import dict_row
        from entry_reminders import list_reminders

        today = datetime.now(timezone.utc).date()
        due = (today - timedelta(days=1)).isoformat()
        person = self.member("Insurance payer")
        peer = self.member("Another driver")
        path = self.root + "/reminders"
        rule = dict(person=person, label="Car insurance", kind="expense", record_category="vehicle",
                    matching_note="Car insurance", first_due=due, cadence="monthly")
        self.request(path, rule | {"record_category": "gig"}, 400)
        self.request(path, rule | {"matching_note": ""}, 400)
        self.request(self.root+"/expense-tags",{"category":"vehicle","name":"Car insurance"},201)
        self.request(path, rule, 201)
        self.request(path, rule, 201)  # Retried request must not duplicate the rule.
        rows = self.request(path)
        self.assertTrue(rows["structured"])
        self.assertEqual(len(rows["reminders"]), 1)
        reminder = rows["reminders"][0]["id"]

        # Description is not a match when a different tag is present. Neither is a
        # same-tag record belonging to someone else, the wrong category, or a refund.
        self.record("expense", person, due, category="vehicle", tag="Gas", note="Car insurance", amount="5")
        self.record("expense", peer, due, category="vehicle", tag="Car insurance", amount="6")
        self.record("expense", person, due, category="work", tag="Car insurance", amount="7")
        self.record("expense", person, due, category="vehicle", tag="Car insurance", amount="-8")
        self.assertEqual(self.request(path)["reminders"][0]["status"], "overdue")
        self.record("expense", person, due, category="vehicle", tag="car INSURANCE", note="Policy payment", amount="9")
        self.assertEqual(self.request(path)["reminders"][0]["status"], "upcoming")

        self.request(self.root+"/expense-tags",{"category":"vehicle","name":"Fuel"},201)
        self.request(path, rule | {"label": "Old record", "matching_note": "Fuel"}, 201)
        with psycopg.connect() as conn:
            conn.execute("""INSERT INTO income_optimizer.expense_entries(person_id,paid_on,kind,amount,description)
                VALUES (%s,%s,'vehicle',10,'Fuel')""",(person,due))
        self.assertTrue(all(row["status"] == "upcoming" for row in self.request(path)["reminders"]))

        # Clearing this occurrence never marks future periods complete.
        self.request(self.root+"/expense-tags",{"category":"vehicle","name":"Service"},201)
        self.request(path, rule | {"label": "Service", "matching_note": "Service"}, 201)
        service = next(row for row in self.request(path)["reminders"] if row["label"] == "Service")
        self.request(path + f"/{service['id']}/skip", {"due": today.isoformat()}, 400)
        self.request(path + f"/{service['id']}/skip", {"due": due})
        self.assertEqual(next(row for row in self.request(path)["reminders"] if row["id"] == service["id"])["status"], "upcoming")
        with psycopg.connect(row_factory=dict_row) as conn:
            future = today + timedelta(days=60)
            selected = next(row for row in list_reminders(conn, self.household, future)["reminders"] if row["id"] == service["id"])
            # Exactly 60 days can land on a future recurring due date.
            # Both due_today and overdue prove the skipped occurrence did not clear it.
            self.assertIn(selected["status"], ("due_today", "overdue"))
            self.assertNotEqual(selected["due"].isoformat(), due)

    def test_structured_expected_income_and_sunday_check_agree(self):
        from datetime import date
        from psycopg.rows import dict_row
        from entry_reminders import list_reminders

        person = self.member("Weekend worker")
        path = self.root + "/reminders"
        base = dict(person=person, cadence="weekly", first_due="2024-02-03")
        self.request(self.root+"/income-sources",{"category":"gig","name":"Orchard"},201)
        self.request(path, base | dict(label="Gig", kind="income", record_category="gig", matching_note="Orchard"), 201)
        self.request(self.root+"/expense-tags",{"category":"vehicle","name":"Gas"},201)
        self.request(path, base | dict(label="Gas", kind="expense", record_category="vehicle", matching_note="Gas"), 201)
        self.record("income", person, "2024-02-03", category="paycheck", note="Orchard", amount="10")
        self.record("expense", person, "2024-02-03", category="vehicle", tag="Repairs", note="Gas", amount="12")

        def check(conn, on):
            missing = sum(row["status"] == "overdue" for row in list_reminders(conn, self.household, on)["reminders"])
            conn.execute("SELECT income_optimizer.run_sunday_reminder_check(%s)", (on,))
            snapshot = conn.execute("""
                SELECT missing_count FROM income_optimizer.reminder_sunday_checks WHERE household_id=%s
            """, (self.household,)).fetchone()["missing_count"]
            return (missing, snapshot)

        with psycopg.connect(row_factory=dict_row) as conn:
            self.assertEqual(check(conn, date(2024, 2, 4)), (2, 2))
            conn.rollback()
        self.record("income", person, "2024-02-03", category="gig", note="ORCHARD", amount="11")
        self.record("expense", person, "2024-02-03", category="vehicle", tag="GAS", note="Receipt", amount="15")
        with psycopg.connect(row_factory=dict_row) as conn:
            self.assertEqual(check(conn, date(2024, 2, 4)), (0, 0))
            conn.rollback()

    def test_recent_source_weeks_exact_totals_empty_weeks_and_paged_details(self):
        person = self.member("Recent fixture")
        base = self.root + "/recent-source-weeks?as_of=2027-01-03"
        for i in range(45):
            self.record("income", person, "2026-12-29" if i < 44 else "2027-01-01",
                        category="gig", amount="1.01", note="DoorDash" if i % 2 else " doordash ")
        # Out of range and future entries must not affect totals.
        self.record("income", person, "2026-10-04", amount="900", note="DoorDash")
        self.record("income", person, "2027-01-04", amount="900", note="DoorDash")
        self.record("income", person, "2026-12-21", category="other", amount="2", note="DoorDash")
        self.record("income", person, "2026-12-31", category="other", amount="-2", note="DoorDash")
        self.request(self.root + "/income-sources", {"category":"paycheck","name":"Inactive employer"},201)
        self.request(self.root+"/income-sources",{"category":"gig","name":"Missing payout"},201)
        self.request(self.root + "/reminders", {"person":person,"label":"Missing payout","kind":"income",
            "record_category":"gig","matching_note":"Missing payout","cadence":"weekly"},201)
        report = self.request(base + "&kind=income")
        for name in ("inactive employer", "missing payout"):
            empty=next(row for row in report["groups"] if row["source"]==name)
            self.assertEqual((empty["total"],empty["count"]),("0.00",0))
            self.assertEqual(len(empty["weeks"]),13)
            self.assertTrue(all(row["count"]==0 for row in empty["weeks"]))
        self.assertEqual((report["start"], report["end"]), ("2026-10-05", "2027-01-03"))
        gig = next(row for row in report["groups"] if row["category"] == "gig" and row["source"]=="doordash")
        self.assertEqual((gig["source"], gig["total"], gig["count"]), ("doordash", "45.45", 45))
        self.assertEqual(len(gig["weeks"]), 13)
        self.assertEqual(gig["weeks"][0], {"week":"2026-12-28", "total":"45.45", "count":45})
        self.assertEqual(gig["weeks"][1], {"week":"2026-12-21", "total":"0.00", "count":0})
        other = next(row for row in report["groups"] if row["category"] == "other")
        self.assertEqual((other["total"], other["count"]), ("0.00", 2))
        path = base + "&kind=income&week=2026-12-28&category=gig&source=doordash"
        page1 = self.request(path)
        page2 = self.request(path + "&offset=40")
        self.assertEqual((len(page1["records"]), page1["next_offset"], len(page2["records"]), page2["next_offset"]), (40, 40, 5, None))
        self.assertEqual(len({row["id"] for row in page1["records"] + page2["records"]}), 45)
        self.assertEqual(sum(Decimal(row["amount"]) for row in page1["records"] + page2["records"]), Decimal("45.45"))
        self.request(base + "&kind=income&week=2026-12-29&category=gig&source=doordash", status=400)
        self.request(base + "&kind=income&week=2026-09-28&category=gig&source=doordash", status=400)

    def test_recent_expense_tags_combine_legacy_descriptions_and_keep_refunds(self):
        person = self.member("Fuel fixture")
        for on, amount, tag, note in [
            ("2026-12-21", "10.00", "Gas", "Receipt 1"),
            ("2026-12-22", "12.50", "gas", "Receipt 2"),
            ("2026-12-23", "15.00", "", " GAS "),
            ("2026-12-24", "-2.50", "Gas", "Refund"),
        ]:
            if tag:
                self.record("expense", person, on, category="vehicle", amount=amount, tag=tag, note=note)
            else:
                with psycopg.connect() as conn:
                    conn.execute("""INSERT INTO income_optimizer.expense_entries(person_id,paid_on,kind,amount,description)
                        VALUES (%s,%s,'vehicle',%s,%s)""",(person,on,amount,note))
        base = self.root + "/recent-source-weeks?kind=expense&as_of=2026-12-27"
        row, = self.request(base)["groups"]
        self.assertEqual((row["label"], row["total"], row["count"]), ("Gas", "35.00",4))
        self.assertEqual(row["weeks"][0], {"week":"2026-12-21","total":"35.00","count":4})
        records = self.request(base + "&week=2026-12-21&category=vehicle&source=gas")["records"]
        self.assertEqual(len(records),4)
        self.assertEqual(sum(Decimal(record["amount"]) for record in records),Decimal("35.00"))
        target=records[0]["id"]
        self.request(self.root + "/records/expense/remove", {"entry":str(target), "confirm":"yes"})
        self.assertEqual(self.request(base)["groups"][0]["count"],3)

    def test_sunday_lookback_reuses_prior_payments_without_fixed_due_dates(self):
        from datetime import date
        from psycopg.rows import dict_row
        from entry_reminders import create_reminder, list_reminders

        person = self.member("Rolling payroll")
        form = dict(person=person, label="Biweekly payroll", kind="income", record_category="paycheck",
                    matching_note="Payroll", cadence="biweekly")
        with psycopg.connect(row_factory=dict_row) as conn:
            create_reminder(conn, self.household, form, date(2026, 12, 26))  # Saturday
            create_reminder(conn, self.household, form, date(2027, 1, 2))  # Retry, not a second rule
            data = list_reminders(conn, self.household, date(2026, 12, 26))
            self.assertTrue(data["rolling"])
            self.assertEqual(len(data["reminders"]), 1)
            self.assertEqual(data["reminders"][0]["first_due"], date(2026, 12, 27))
            self.assertEqual(data["reminders"][0]["status"], "upcoming")
        self.record("income", person, "2026-12-12", category="paycheck", note="Payroll")  # Too old
        with psycopg.connect(row_factory=dict_row) as conn:
            self.assertEqual(list_reminders(conn, self.household, date(2026, 12, 27))["reminders"][0]["status"], "due_today")

        def check(on, expected_missing):
            with psycopg.connect(row_factory=dict_row) as conn:
                result = list_reminders(conn, self.household, on)["reminders"][0]
                self.assertEqual(result["status"] != "upcoming", expected_missing)
                conn.execute("SELECT income_optimizer.run_sunday_reminder_check(%s)", (on,))
                count = conn.execute("""
                    SELECT missing_count FROM income_optimizer.reminder_sunday_checks WHERE household_id=%s
                """, (self.household,)).fetchone()["missing_count"]
                self.assertEqual(count, int(expected_missing))

        # Earlier wrong-window payment cannot satisfy the lookback.
        # The actual Saturday payment is still counted retroactively; when
        # it leaves the next 14-day interval, a missing paycheck is flagged.
        self.record("income", person, "2026-12-26", category="paycheck", note="Payroll")
        check(date(2026, 12, 27), False)
        check(date(2027, 1, 3), False)
        check(date(2027, 1, 10), True)
        # Monday payment resolves the warning without changing its real date.
        self.record("income", person, "2027-01-11", category="paycheck", note="Payroll")
        with psycopg.connect(row_factory=dict_row) as conn:
            self.assertEqual(list_reminders(conn, self.household, date(2027, 1, 11))["reminders"][0]["status"], "upcoming")
        check(date(2027, 1, 17), False)

    def test_sunday_quarterly_lookback_and_dismissal(self):
        from datetime import date
        from psycopg.rows import dict_row
        from entry_reminders import create_reminder, list_reminders, change_reminder, sunday_lookback

        person = self.member("Quarterly insurance")
        form = dict(person=person, label="Insurance", kind="expense", record_category="vehicle",
                    matching_note="Insurance", cadence="quarterly")
        with psycopg.connect(row_factory=dict_row) as conn:
            create_reminder(conn, self.household, form, date(2026, 5, 30))
        self.record("expense", person, "2026-02-27", category="vehicle", tag="Insurance")
        self.record("expense", person, "2026-02-28", category="vehicle", tag="Insurance")
        with psycopg.connect(row_factory=dict_row) as conn:
            row = list_reminders(conn, self.household, date(2026, 5, 31))["reminders"][0]
            self.assertEqual(row["status"], "upcoming")  # Feb 28 is inclusive after month clamping.
            self.assertEqual(sunday_lookback(row, date(2026, 5, 31))[1], date(2026, 2, 28))
            conn.execute("SELECT income_optimizer.run_sunday_reminder_check(%s)", (date(2026, 5, 31),))
            self.assertEqual(conn.execute("SELECT missing_count FROM income_optimizer.reminder_sunday_checks WHERE household_id=%s", (self.household,)).fetchone()["missing_count"], 0)
            row = list_reminders(conn, self.household, date(2026, 6, 7))["reminders"][0]
            self.assertEqual(row["status"], "due_today")
            change_reminder(conn, self.household, str(row["id"]), "skip", {"due":"2026-06-07"}, date(2026, 6, 7))
            # Not needed this time pauses one quarter, not the rule itself.
            row = list_reminders(conn, self.household, date(2026, 8, 30))["reminders"][0]
            self.assertEqual(row["status"], "upcoming")
            self.assertEqual(row["due"], date(2026, 9, 13))
            conn.execute("SELECT income_optimizer.run_sunday_reminder_check(%s)", (date(2026, 8, 30),))
            self.assertEqual(conn.execute("SELECT missing_count FROM income_optimizer.reminder_sunday_checks WHERE household_id=%s", (self.household,)).fetchone()["missing_count"], 0)
            self.assertEqual(list_reminders(conn, self.household, date(2026, 9, 13))["reminders"][0]["status"], "due_today")
            conn.execute("SELECT income_optimizer.run_sunday_reminder_check(%s)", (date(2026, 9, 13),))
            self.assertEqual(conn.execute("SELECT missing_count FROM income_optimizer.reminder_sunday_checks WHERE household_id=%s", (self.household,)).fetchone()["missing_count"], 1)

    def test_sunday_rule_can_be_created_through_api_without_date(self):
        from datetime import datetime, timezone
        from entry_reminders import sunday_on_or_after
        person = self.member("API rolling")
        today = datetime.now(timezone.utc).date()
        form = dict(person=person, label="Mileage", kind="mileage", cadence="weekly")
        path = self.root + "/reminders?as_of=" + today.isoformat()
        self.request(path, form, 201)
        self.request(path, form, 201)
        row, = self.request(path)["reminders"]
        self.assertTrue(row["rolling"])
        self.assertEqual(row["first_due"], sunday_on_or_after(today).isoformat())

    def test_calendar_recurrences_keep_anchor_and_share_sunday_matching(self):
        from datetime import date
        from psycopg.rows import dict_row
        from entry_reminders import deadline_window, list_reminders

        for cadence, anchor, due, before, after, following in (
            ("quarterly", "2024-01-31", "2024-04-30", "2024-04-28", "2024-05-05", "2024-07-31"),
            ("semiannual", "2023-08-31", "2024-02-29", "2024-02-25", "2024-03-03", "2024-08-31"),
            ("yearly", "2024-02-29", "2025-02-28", "2025-02-23", "2025-03-02", "2026-02-28"),
        ):
            with self.subTest(cadence=cadence):
                household = self.request("/households", {"name": cadence}, 201)["id"]
                root = f"/households/{household}"
                person = str(self.request(root + "/people", {"name": "Fixture"}, 201)["id"])
                rule = dict(person=person, kind="expense", record_category="vehicle", matching_note="Insurance",
                            label="Insurance", first_due=anchor, cadence=cadence)
                self.request(root + "/expense-tags", {"category":"vehicle","name":"Insurance"},201)
                self.request(root + "/reminders", rule, 201)
                self.request(root + "/records/expense", dict(person=person, date=anchor, category="vehicle",
                             tag="Insurance", note="", amount="100"), 201)
                anchor_date, due_date, next_date = map(date.fromisoformat, (anchor, due, following))
                self.assertEqual(deadline_window(anchor_date, cadence, date.fromisoformat(before))[2], due_date)
                self.assertEqual(deadline_window(anchor_date, cadence, due_date)[0], due_date)
                self.assertEqual(deadline_window(anchor_date, cadence, due_date)[2], next_date)

                with psycopg.connect(row_factory=dict_row) as conn:
                    for on, expected in ((before, 0), (after, 1)):
                        day = date.fromisoformat(on)
                        actual = sum(row["status"] == "overdue" for row in list_reminders(conn, household, day)["reminders"])
                        self.assertEqual(actual, expected)
                        conn.execute("SELECT income_optimizer.run_sunday_reminder_check(%s)", (day,))
                        self.assertEqual(conn.execute("""
                            SELECT missing_count FROM income_optimizer.reminder_sunday_checks WHERE household_id=%s
                        """, (household,)).fetchone()["missing_count"], expected)
                    conn.rollback()
                self.request(root + "/records/expense", dict(person=person, date=due, category="vehicle",
                             tag="Insurance", note="", amount="100"), 201)
                with psycopg.connect(row_factory=dict_row) as conn:
                    day = date.fromisoformat(after)
                    self.assertEqual(list_reminders(conn, household, day)["reminders"][0]["status"], "upcoming")
                    conn.execute("SELECT income_optimizer.run_sunday_reminder_check(%s)", (day,))
                    self.assertEqual(conn.execute("""
                        SELECT missing_count FROM income_optimizer.reminder_sunday_checks WHERE household_id=%s
                    """, (household,)).fetchone()["missing_count"], 0)
                    conn.rollback()

    def test_mileage_expectation_retry_does_not_duplicate_rule(self):
        person = self.member("Weekly mileage")
        rule = dict(person=person, kind="mileage", label="Mileage", first_due="2026-01-04", cadence="weekly")
        self.request(self.root + "/reminders", rule, 201)
        self.request(self.root + "/reminders", rule, 201)
        self.assertEqual(len(self.request(self.root + "/reminders")["reminders"]), 1)

    def test_person_rename_updates_historical_labels_without_changing_totals(self):
        person = self.member("Jo")
        self.record("income", person, category="paycheck", amount="810.72", note="Payroll")
        self.record("expense", person, amount="15.02", tag="Equipment", note="")
        self.request(self.root + f"/people/{person}/rename", {"name": "  José 李  "})
        self.assertEqual(self.history()["records"][0]["person"], "José 李")
        self.assertEqual(self.history(query="&kind=expense")["records"][0]["person"], "José 李")
        self.assertEqual(self.report()["net"], "795.70")

    def test_same_source_name_can_be_saved_for_two_income_categories(self):
        person = self.member("Employer and client")
        sources = self.root + "/income-sources"
        for category, amount in (("paycheck", "975.00"), ("gig", "135.25")):
            self.request(sources, {"category": category, "name": "Orchard"}, 201)
            self.record("income", person, category=category, amount=amount, note="Orchard")
            self.assertEqual(self.request(sources + f"?category={category}")["sources"], ["Orchard"])
        self.assertEqual(self.request(sources + "?category=other")["sources"], [])
        totals = self.report()["rows"][0]
        self.assertEqual((totals["paycheck_income"], totals["gig_income"]), ("975.00", "135.25"))
