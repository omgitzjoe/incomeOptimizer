import unittest

from medicaid_limits import compare_monthly_income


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
        self.assertEqual(self.compare(state="UT")["reason"], "unsupported_program")
        self.assertEqual(self.compare(program="CHIP")["reason"], "unsupported_program")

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


if __name__ == "__main__":
    unittest.main()
