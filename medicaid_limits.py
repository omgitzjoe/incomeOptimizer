"""Published Medicaid monthly threshold comparison, not an eligibility rule engine."""

from dataclasses import dataclass
from decimal import Decimal, ROUND_HALF_UP
import re

from medicaid_reference import ADULT_SOURCE, MEDICAID_REFERENCE, NO_EXPANSION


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


# Preserve the state's published dollar rounding. Partial effective months are
# excluded because the comparison accepts a month, without a day.
SCHEDULES = {
    ("CA", "adult_expansion"): (
        IncomeLimitSchedule(
            "2026-01", "2026-12", (1836, 2490, 3143, 3795, 4450, 5102, 5755, 6409, 7062, 7715, 8369, 8825), 655,
            "https://www.dhcs.ca.gov/services/medi-cal-resources/medi-cal-eligibility-division/all-county-welfare-directors-medi-cal-eligibility-division-information-letters/2026-fpl-calculation-chart-monthly-values-enclosure-1/",
        ),
    ),
    ("HI", "adult_expansion"): (
        IncomeLimitSchedule(
            "2026-02", "2026-12", (2112, 2863, 3614, 4365, 5116, 5867, 6618, 7369, 8120, 8870), 750,
            "https://medquest.hawaii.gov/api/media/file/2026%20PPDO%20MAGI%20and%20MAGI-Excepted%20Income%20Standards%20CHART.pdf",
        ),
    ),
    ("ID", "adult_expansion"): (
        IncomeLimitSchedule(
            "2026-01",
            "2026-12",
            (1836, 2489, 3142, 3795, 4449, 5102, 5755, 6408),
            654,
            "https://healthandwelfare.idaho.gov/medicaid-program-income-limits",
        ),
    ),
    ("NJ", "adult_expansion"): (
        IncomeLimitSchedule(
            "2026-01", "2026-12", (1836, 2489, 3142, 3795, 4449, 5102, 5755, 6408), 654,
            "https://nj.gov/humanservices/dmahs/documents/providers-stakeholders/resources/medicaid/2026/26-03_Income_Eligibility_Standards_Effective_January-1-2026.pdf",
        ),
    ),
    ("OR", "adult_expansion"): (
        IncomeLimitSchedule(
            "2026-03", "2026-12", (1836, 2489, 3142, 3795, 4449, 5102, 5755, 6408, 7061, 7715), 654,
            "https://www.oregon.gov/oha/HSD/OHP/Policies/200-0315-030126.pdf#page=3",
        ),
    ),
    ("VA", "adult_expansion"): (
        IncomeLimitSchedule(
            "2026-02", "2026-12", (1836, 2489, 3142, 3795, 4449, 5102, 5755, 6408), 654,
            "https://townhall.virginia.gov/l/GetFile.cfm?File=Meeting%5C64%5C42265%5CAgenda_DMAS_42265_v3.pdf#page=45",
        ),
    ),
    ("WA", "adult_expansion"): (
        IncomeLimitSchedule(
            "2026-07", "2026-12", (1835, 2490, 3142, 3795, 4449, 5102, 5755, 6409, 7061, 7714), 654,
            "https://www.hca.wa.gov/assets/free-or-low-cost/income-standards-20260701.pdf",
        ),
    ),
}
STATE_CODES = frozenset(MEDICAID_REFERENCE)
EXPANSION_STATES = STATE_CODES - NO_EXPANSION
FPL_SOURCE = "https://www.hhs.gov/guidance/document/2026-federal-poverty-level-standards"


@dataclass(frozen=True)
class FederalPovertyBenchmark:
    # The federal guidelines were published mid-January. Use the first full
    # month, and avoid treating this as a state's effective date or rounding rule.
    effective_month = "2026-02"
    supported_through_month = "2026-12"
    source_url = ADULT_SOURCE
    first_person: int
    additional_person: int

    def limit(self, size: int) -> Decimal:
        annual_poverty = self.first_person + (size - 1) * self.additional_person
        return (Decimal(annual_poverty * 138) / 1200).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)


CONTIGUOUS = FederalPovertyBenchmark(15960, 5680)
ALASKA = FederalPovertyBenchmark(19950, 7100)


def supported_states():
    return sorted(EXPANSION_STATES)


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
        "limit_basis": None,
        "poverty_guidelines_url": None,
    }
    if not isinstance(state, str) or not isinstance(program, str):
        return dict(result, reason="unsupported_program")
    schedules = SCHEDULES.get((state, program), ())
    if not schedules and program == "adult_expansion" and state in EXPANSION_STATES:
        schedules = (ALASKA if state == "AK" else CONTIGUOUS,)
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
    benchmark = isinstance(schedule, FederalPovertyBenchmark)
    result.update(
        source_url=schedule.source_url,
        effective_month=None if benchmark else schedule.effective_month,
        limit_basis="fpl_benchmark" if benchmark else "published_state_limit",
        poverty_guidelines_url=FPL_SOURCE if benchmark else None,
    )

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
