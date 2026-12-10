"""Published Medicaid monthly threshold comparison, not an eligibility rule engine."""

from dataclasses import dataclass
from decimal import Decimal
import re


@dataclass(frozen=True)
class IncomeLimitSchedule:
    effective_month: str
    supported_through_month: str
    monthly_limits: tuple[int, ...]
    additional_member: int
    source_url: str

    def limit(self, size: int) -> Decimal:
        if size <= len(self.monthly_limits):
            return Decimal(self.monthly_limits[size - 1])
        return Decimal(
            self.monthly_limits[-1]
            + (size - len(self.monthly_limits)) * self.additional_member
        )


# Idaho DHW's Adult Medicaid (including Expansion) table says effective January
# 2026. Support only verified calendar months; do not assume rates carry into 2027.
# Use the published amounts rather than recomputing rounded dollar thresholds.
SCHEDULES = {
    ("ID", "adult_expansion"): (
        IncomeLimitSchedule(
            "2026-01",
            "2026-12",
            (1836, 2489, 3142, 3795, 4449, 5102, 5755, 6408),
            654,
            "https://healthandwelfare.idaho.gov/medicaid-program-income-limits",
        ),
    ),
}
STATE_CODES = frozenset("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split())


def supported_states():
    return sorted({state for state, _ in SCHEDULES})


_MONTH = re.compile(r"[0-9]{4}-(?:0[1-9]|1[0-2])")
_SIZE = re.compile(r"[0-9]{1,3}")
_AMOUNT = re.compile(r"(?:[0-9]{1,12}(?:\.[0-9]{1,2})?|\.[0-9]{1,2})")


def compare_monthly_income(state, program, month, household_size, monthly_income):
    """Compare user-entered monthly countable household income to a known table.

    The caller must never supply unconfirmed person-level ledger totals, a rolling
    average, or year-to-date income in place of an estimate for this household/month.
    Dollar fields are serialized as decimal strings and an explicit zero is valid.
    """
    result = {
        "status": "not_enough_info",
        "reason": None,
        "month": month if isinstance(month, str) and _MONTH.fullmatch(month) else None,
        "household_size": None,
        "monthly_income": None,
        "monthly_limit": None,
        "amount_over": None,
        "source_url": None,
        "effective_month": None,
    }
    if not isinstance(state, str) or not isinstance(program, str):
        return dict(result, reason="unsupported_program")
    schedules = SCHEDULES.get((state, program), ())
    if not schedules:
        return dict(result, reason="unsupported_program")
    result["source_url"] = schedules[-1].source_url
    if result["month"] is None:
        return dict(result, reason="invalid_month")
    schedule = next((
        entry for entry in reversed(schedules)
        if entry.effective_month <= month <= entry.supported_through_month
    ), None)
    if schedule is None:
        return dict(result, reason="no_verified_limit")
    result.update(source_url=schedule.source_url, effective_month=schedule.effective_month)

    if type(household_size) is int:
        size = household_size
    elif isinstance(household_size, str) and _SIZE.fullmatch(household_size.strip()):
        size = int(household_size)
    else:
        size = 0
    if not 1 <= size <= 999:
        return dict(result, reason="invalid_household_size")
    limit = schedule.limit(size)
    result.update(household_size=size, monthly_limit=f"{limit:.2f}")

    if isinstance(monthly_income, (str, Decimal)) or type(monthly_income) is int:
        amount_text = str(monthly_income).strip()
    else:
        amount_text = ""
    if not _AMOUNT.fullmatch(amount_text):
        return dict(result, reason="invalid_monthly_income")
    amount = Decimal(amount_text)
    difference = amount - limit
    return dict(
        result,
        status="over_limit" if difference > 0 else "under_limit" if difference < 0 else "at_limit",
        monthly_income=f"{amount:.2f}",
        amount_over=f"{max(Decimal(0), difference):.2f}",
    )
