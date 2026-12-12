"""January 2026 KFF/Georgetown Medicaid and CHIP income standards by jurisdiction."""

KFF = "https://www.kff.org/affordable-care-act/state-indicator/"
ADULT_SOURCE = KFF + "medicaid-income-eligibility-limits-for-adults-as-a-percent-of-the-federal-poverty-level/"
PREGNANCY_SOURCE = KFF + "medicaid-and-chip-income-eligibility-limits-for-pregnant-women-as-a-percent-of-the-federal-poverty-level/"
CHILD_SOURCE = KFF + "medicaid-and-chip-income-eligibility-limits-for-children-as-a-percent-of-the-federal-poverty-level/"
EXPANSION_SOURCE = "https://www.kff.org/affordable-care-act/status-of-state-medicaid-expansion-decisions/"
NO_EXPANSION = frozenset("AL FL GA KS MS SC TN TX WI WY".split())

# Columns retain the survey's reported values, including CHIP-funded Medicaid ranges.
# Blank means the pathway is unreported or unavailable in this table.
MEDICAID_REFERENCE = {
    "AL": "18%||146%||317%|146%||146%||146%|107%-146%|317%|317%",
    "AK": "138%|138%|230%|||177%|159%-208%|177%|159%-208%|177%|124%-208%|M-CHIP only|208%",
    "AZ": "138%|138%|161%|||152%||146%||138%|104%-138%|230%|230%",
    "AR": "138%|138%|214%||214%|147%||147%||147%|107%-147%|216%|216%",
    "CA": "138%|138%|213%||322%|208%|208%-266%|142%|142%-266%|133%|108%-266%|M-CHIP only|266%",
    "CO": "138%|138%|195%|260%|265%|147%||147%||147%|108%-147%|265%|265%",
    "CT": "138%|138%|263%||263%|201%||201%||201%||323%|323%",
    "DE": "138%|138%|217%|||217%|194%-217%|147%||138%|110%-138%|217%|217%",
    "DC": "138%|138%|324%||324%|324%|206%-324%|324%|146%-324%|324%|112%-324%|M-CHIP only|324%",
    "FL": "26%||196%|||211%|192%-211%|145%||138%|112%-138%|215%|215%",
    "GA": "100%|100%|225%|||210%||154%||138%|113%-138%|252%|252%",
    "HI": "138%|138%|196%|||191%|191%-313%|139%|139%-313%|133%|133%-313%|M-CHIP only|313%",
    "ID": "138%|138%|138%|||147%||147%||138%|107%-138%|190%|190%",
    "IL": "138%|138%|213%||213%|142%|142%-318%|142%|142%-318%|142%|108%-318%|M-CHIP only|318%",
    "IN": "138%|138%|213%|||213%|157%-213%|163%|141%-163%|163%|106%-163%|255%|255%",
    "IA": "138%|138%|220%|||305%|240%-305%|172%||172%|122%-172%|307%|307%",
    "KS": "38%||171%|||171%||154%||138%|113%-138%|255%|255%",
    "KY": "138%|138%|195%|218%||195%|195%-218%|142%|142%-218%|109%|109%-218%|M-CHIP only|218%",
    "LA": "138%|138%|138%||214%|142%|142%-217%|142%|142%-217%|142%|108%-217%|255%|255%",
    "ME": "138%|138%|214%||213%|305%|191%-208%|305%|140%-208%|305%|132%-208%|M-CHIP only|305%",
    "MD": "138%|138%|264%||264%|194%|194%-322%|138%|138%-322%|133%|109%-322%|M-CHIP only|322%",
    "MA": "138%|138%|205%||205%|205%|185%-205%|155%|133%-155%|155%|114%-155%|305%|305%",
    "MI": "138%|138%|200%||200%|195%|195%-217%|160%|143%-217%|160%|109%-217%|M-CHIP only|217%",
    "MN": "138%|138%|283%||283%|288%|275%-288%|280%||280%||M-CHIP only|288%",
    "MS": "21%||199%|||199%||148%||138%|107%-138%|214%|214%",
    "MO": "138%|138%|196%|305%|305%|201%||148%|148%-155%|148%|110%-155%|305%|305%",
    "MT": "138%|138%|162%|||148%||148%||133%|109%-148%|266%|266%",
    "NE": "138%|138%|199%||202%|162%|162%-218%|145%|145%-218%|133%|109%-218%|M-CHIP only|218%",
    "NV": "138%|138%|205%|||165%||165%||138%|122%-138%|205%|205%",
    "NH": "138%|138%|201%|||196%|196%-323%|196%|196%-323%|196%|196%-323%|M-CHIP only|323%",
    "NJ": "138%|138%|194%|205%||199%||147%||147%|107%-147%|355%|355%",
    "NM": "138%|138%|255%|||240%|200%-305%|240%|200%-305%|190%|138%-245%|M-CHIP only|305%",
    "NY": "138%|138%|223%||223%|223%||154%||154%|110%-154%|405%|405%",
    "NC": "138%|138%|201%|||194%|194%-216%|141%|141%-216%|107%|107%-216%|M-CHIP only|216%",
    "ND": "138%|138%|175%|||147%|147%-205%|147%|147%-205%|133%|111%-205%|M-CHIP only|205%",
    "OH": "138%|138%|205%|||156%|141%-211%|156%|141%-211%|156%|107%-211%|M-CHIP only|211%",
    "OK": "138%|138%|210%||210%|210%|169%-210%|210%|151%-210%|210%|115%-210%|M-CHIP only|210%",
    "OR": "138%|138%|190%||190%|185%|133%-305%|133%|133%-305%|133%|100%-305%|M-CHIP only|305%",
    "PA": "138%|138%|220%|||220%||162%||138%|119%-138%|319%|319%",
    "RI": "138%|138%|190%|258%|258%|190%|190%-266%|142%|142%-266%|133%|109%-266%|M-CHIP only|266%",
    "SC": "67%||199%|||194%|194%-213%|143%|143%-213%|133%|107%-213%|M-CHIP only|213%",
    "SD": "138%|138%|138%||138%|187%|147%-187%|187%|147%-187%|187%|111%-187%|209%|209%",
    "TN": "105%||255%||255%|195%|195%-216%|142%|142%-216%|133%|109%-216%|255%|255%",
    "TX": "15%||203%||207%|203%||149%||138%|109%-138%|206%|206%",
    "UT": "138%|138%|144%|||144%||144%||138%|105%-138%|205%|205%",
    "VT": "138%|138%|213%|||317%|237%-317%|317%|237%-317%|317%|237%-317%|M-CHIP only|317%",
    "VA": "138%|138%|143%|205%|205%|148%||148%||148%|109%-148%|205%|205%",
    "WA": "138%|138%|215%||215%|215%||215%||215%||317%|317%",
    "WV": "138%|138%|185%|305%||163%||146%||138%|108%-138%|305%|305%",
    "WI": "100%|100%|306%||306%|306%||191%||133%|101%-156%|306%|306%",
    "WY": "43%||159%|||154%|154%-205%|154%|154%-205%|133%|119%-205%|M-CHIP only|205%",
}

GROUPS = (
    ("Adults", ADULT_SOURCE, (
        "Parents and caretakers (family of three)", "Other adults (individual)",
    )),
    ("Pregnancy", PREGNANCY_SOURCE, (
        "Medicaid", "CHIP pregnancy coverage", "CHIP from conception through pregnancy",
    )),
    ("Children", CHILD_SOURCE, (
        "Medicaid under age 1", "CHIP-funded Medicaid under age 1",
        "Medicaid ages 1–5", "CHIP-funded Medicaid ages 1–5",
        "Medicaid ages 6–18", "CHIP-funded Medicaid ages 6–18",
        "Separate CHIP", "Highest reported Medicaid or CHIP limit",
    )),
)


def state_reference(state):
    data = MEDICAID_REFERENCE.get(state)
    if data is None:
        return None
    values = iter(data.split("|"))
    groups = []
    for title, source_url, labels in GROUPS:
        metrics = [{"label": label, "value": value} for label, value in zip(labels, values) if value]
        groups.append({"title": title, "source_url": source_url, "metrics": metrics})
    note = {
        "GA": "Georgia Pathways is a waiver with additional requirements, including qualifying activities.",
        "WI": "Wisconsin covers certain adults through BadgerCare Plus under its own rules.",
    }.get(state)
    return {
        "adult_note": note,
        "as_of": "2026-01",
        "adult_expansion": state not in NO_EXPANSION,
        "expansion_source_url": EXPANSION_SOURCE,
        "groups": groups,
    }
