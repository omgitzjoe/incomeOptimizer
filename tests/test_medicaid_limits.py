import re
from decimal import Decimal
import unittest

from medicaid_limits import STATE_CODES, compare_monthly_income, supported_states
from medicaid_reference import MEDICAID_REFERENCE, state_reference


class MonthlyMedicaidLimitTest(unittest.TestCase):
    def compare(self, **overrides):
        args = {
            "state": "ID",
            "program": "adult_expansion",
            "month": "2026-12",
            "household_size": 6,
            "monthly_income": "5102.00",
        }
        args.update(overrides)
        return compare_monthly_income(**args)

    def test_threshold_boundary_and_cents(self):
        exact = self.compare()
        self.assertEqual(exact["status"], "at_limit")
        self.assertEqual(exact["monthly_limit"], "5102.00")
        self.assertEqual(exact["amount_over"], "0.00")
        self.assertEqual(self.compare(monthly_income="5101.99")["status"], "under_limit")
        above = self.compare(monthly_income="5102.01")
        self.assertEqual(above["status"], "over_limit")
        self.assertEqual(above["amount_over"], "0.01")

    def test_uses_published_household_rows_and_additional_person_formula(self):
        rows = ["1836", "2489", "3142", "3795", "4449", "5102", "5755", "6408", "7062", "7716"]
        self.assertEqual(
            [self.compare(household_size=str(size))["monthly_limit"] for size in range(1, 11)],
            [row + ".00" for row in rows],
        )
        self.assertEqual(self.compare()["effective_month"], "2026-01")
        self.assertTrue(self.compare()["source_url"].startswith("https://healthandwelfare.idaho.gov/"))

    def test_fails_closed_outside_verified_period_or_program(self):
        self.assertEqual(self.compare(month="2026-01")["status"], "at_limit")
        for month in ("2025-12", "2027-01"):
            result = self.compare(month=month)
            self.assertEqual(result["status"], "not_enough_info")
            self.assertEqual(result["reason"], "no_verified_limit")
            self.assertIsNone(result["monthly_limit"])
        self.assertEqual(self.compare(month="2026-00")["reason"], "invalid_month")
        self.assertEqual(self.compare(state="TX")["reason"], "unsupported_program")
        self.assertEqual(self.compare(program="CHIP")["reason"], "unsupported_program")

    def test_all_jurisdictions_have_reference_data_and_correct_expansion_routing(self):
        non_expansion = set("AL FL GA KS MS SC TN TX WI WY".split())
        self.assertEqual(len(STATE_CODES), 51)
        self.assertEqual(set(supported_states()), STATE_CODES - non_expansion)
        for state in STATE_CODES:
            with self.subTest(state=state):
                reference = state_reference(state)
                self.assertEqual(reference["as_of"], "2026-01")
                self.assertEqual(reference["adult_expansion"], state not in non_expansion)
                self.assertEqual(len(MEDICAID_REFERENCE[state].split("|")), 13)
                self.assertTrue(all(group["metrics"] for group in reference["groups"]))
                for group in reference["groups"]:
                    for metric in group["metrics"]:
                        self.assertRegex(metric["value"], re.compile(r"^(?:[0-9]+%(?:-[0-9]+%)?|M-CHIP only)$"))
                self.assertEqual(self.compare(state=state)["monthly_limit"] is None, state in non_expansion)
        self.assertIsNone(state_reference("XX"))

    def test_federal_estimates_use_geographic_guidelines_and_never_relabel_idaho(self):
        for state, size, expected in (
            ("DC", 1, "1835.40"), ("CO", 6, "5101.40"), ("AK", 1, "2294.25"),
            ("AK", 9, "8826.25"),
        ):
            with self.subTest(state=state, size=size):
                result = self.compare(state=state, household_size=size, monthly_income=expected)
                self.assertEqual(result["status"], "at_limit")
                self.assertEqual(result["limit_basis"], "fpl_benchmark")
                self.assertIsNone(result["effective_month"])
                self.assertTrue(result["poverty_guidelines_url"])
        self.assertEqual(self.compare()["limit_basis"], "published_state_limit")
        self.assertIsNone(self.compare(state="DC", month="2026-01")["monthly_limit"])
        self.assertIsNone(self.compare(state="DC", month="2027-01")["monthly_limit"])
        self.assertIsNotNone(self.compare(state="DC", month="2026-02")["monthly_limit"])

    def test_published_tables_override_federal_rounding_and_out_of_range_months(self):
        for state, size, expected in (
            ("CA", 3, "3143.00"), ("HI", 1, "2112.00"), ("HI", 11, "9620.00"),
            ("NJ", 2, "2489.00"), ("OR", 9, "7061.00"), ("VA", 1, "1836.00"), ("WA", 1, "1835.00"),
        ):
            with self.subTest(state=state, size=size):
                result = self.compare(state=state, household_size=size, monthly_income=expected)
                self.assertEqual(result["status"], "at_limit")
                self.assertEqual(result["limit_basis"], "published_state_limit")
        self.assertIsNone(self.compare(state="WA", month="2026-03")["monthly_limit"])

    def test_requires_explicit_valid_inputs_and_keeps_limit_when_income_missing(self):
        for value in (None, "", "-1", "200.002", "5e3", "NaN", float("inf"), True, {}, []):
            with self.subTest(value=value):
                result = self.compare(monthly_income=value)
                self.assertEqual(result["status"], "not_enough_info")
                self.assertEqual(result["reason"], "invalid_monthly_income")
                self.assertEqual(result["monthly_limit"], "5102.00")
        for value in (None, "", -1, 0, 1000, "2.5", True):
            with self.subTest(value=value):
                self.assertEqual(self.compare(household_size=value)["reason"], "invalid_household_size")
        self.assertEqual(self.compare(monthly_income="0")["status"], "under_limit")

    def test_every_jurisdiction_month_and_household_boundary(self):
        # Exhaustively exercise shipped reference data (not an independent
        # re-verification of legal tables). All supported months, all 51
        # jurisdictions, representative sizes including the maximum.
        for state in sorted(STATE_CODES):
            for month in [f"2026-{m:02}" for m in range(1,13)] + ["2025-12","2027-01"]:
                previous_limit = None
                for size in (1,2,3,4,7,8,9,10,12,13,50,999):
                    with self.subTest(state=state, month=month, size=size):
                        result = self.compare(state=state, month=month, household_size=size, monthly_income="0")
                        if result["monthly_limit"] is None:
                            self.assertEqual(result["status"], "not_enough_info")
                            self.assertIsNone(result["amount_over"])
                            continue
                        threshold = Decimal(result["monthly_limit"])
                        self.assertGreater(threshold, 0)
                        if previous_limit is not None:
                            self.assertGreater(threshold, previous_limit)
                        previous_limit = threshold
                        for delta,status in ((Decimal("-.01"),"under_limit"),(Decimal("0"),"at_limit"),(Decimal(".01"),"over_limit")):
                            comparison=self.compare(state=state,month=month,household_size=size,monthly_income=f"{threshold+delta:.2f}")
                            self.assertEqual(comparison["status"],status)
                            self.assertEqual(Decimal(comparison["amount_over"]),max(delta,0))
                            self.assertEqual(comparison["monthly_limit"],result["monthly_limit"])



if __name__ == "__main__":
    unittest.main()
