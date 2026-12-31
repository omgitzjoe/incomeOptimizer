"""Verify comparison optimization independently of database fixtures."""
from decimal import Decimal as D
import unittest
from unittest.mock import patch

from ledger_report import calculate_rows, totals, vehicle_comparison

def row(gig, work, total, vehicle, other=0, paycheck=0):
    return {
        "gig_income": D(gig), "work_miles": None if work is None else D(work),
        "total_miles": None if total is None else D(total), "vehicle_spending": D(vehicle),
        "other_work_spending": D(other), "paycheck_income": D(paycheck), "other_income": D(0),
    }

class ComparisonTest(unittest.TestCase):
    def test_reuse_selected_method_without_changing_totals(self):
        households = [
            [], [row(0, None, None, 0)], [row(100, None, None, 20, 3)],
            [row(100, 0, 0, 20)], [row(100, 5, 10, 20), row(0, None, None, 13, 1, 212)],
            [row(100, 13, 14, 23), row(-11, 0, 31, -7)],
        ]
        rate = D("0.765")
        for raw in households:
            for selected_rate, comparison_rate in [(None, None), (None, rate), (rate, rate)]:
                with self.subTest(raw=raw, selected_rate=selected_rate, comparison_rate=comparison_rate):
                    selected = calculate_rows(raw, selected_rate)
                    def expected(method):
                        rows = calculate_rows(raw, method)
                        return dict(**totals(rows), vehicle_expenses=sum((r["vehicle_expenses"] for r in rows), D("0.00")))
                    oracle = {"actual": expected(None), "mileage": None if comparison_rate is None else expected(rate)}
                    with patch("ledger_report.calculate_rows", wraps=calculate_rows) as calculate:
                        actual = vehicle_comparison(selected, comparison_rate, applied_rate=selected_rate)
                        self.assertEqual(actual, oracle)
                        self.assertEqual(calculate.call_count, 0 if comparison_rate is None else 1)

if __name__ == "__main__":
    unittest.main()
