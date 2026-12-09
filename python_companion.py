"""Read-only, local PostgreSQL reports for Income Optimizer."""

import argparse
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import os

import psycopg
from psycopg.rows import dict_row

from ledger_report import report_rows


def positive_id(value: str) -> int:
    number = int(value)
    if not 1 <= number <= 2**63 - 1:
        raise argparse.ArgumentTypeError("household ID must be a positive 64-bit integer")
    return number


def rate_per_mile(value: str) -> Decimal:
    try:
        rate = Decimal(value)
    except InvalidOperation as exc:
        raise argparse.ArgumentTypeError("enter a decimal amount per mile") from exc
    if not rate.is_finite() or not 0 <= rate <= 1000:
        raise argparse.ArgumentTypeError("mileage rate must be between 0 and 1000")
    return rate


def money(value: Decimal | None) -> str:
    return "unavailable" if value is None else f"${value:,.2f}"


def show_households(conn: psycopg.Connection) -> None:
    rows = conn.execute(
        "SELECT id, name FROM income_optimizer.households ORDER BY id"
    ).fetchall()
    if not rows:
        print("No households in this database.")
    for row in rows:
        print(f"{row['id']}: {row['name']}")


def show_report(conn: psycopg.Connection, args: argparse.Namespace) -> bool:
    rows = report_rows(conn, args.household, args.start, args.end)
    if not rows:
        print(f"No people found in household {args.household}.")
        return False

    print(f"Household {args.household} | {args.start} through {args.end} (inclusive)")
    for row in rows:
        print(f"\n{row['person_name']}")
        print(f"  Paychecks: {money(row['paycheck_income'])}")
        if row["gig_gross"] is not None:
            print(f"  Known gross gig earnings: {money(row['gig_gross'])}")
            print(f"  Platform fees withheld: {money(row['gig_fees'])}")
            print(f"  Known gig deposits: {money(row['gig_deposits'])}")
            print(f"  Gig cash after work costs: {money(row['gig_cash_after_work_costs'])}")
        if row["unclassified_gig_count"]:
            print("  Some gig entries are unclassified; cash and profit totals are unavailable.")
        print(f"  Other income: {money(row['other_income'])}")
        print(f"  Other work spending: {money(row['other_work_spending'])}")
        print(f"  Recorded vehicle spending: {money(row['vehicle_spending'])}")
        work_miles, total_miles = row["work_miles"], row["total_miles"]
        if total_miles is None:
            print("  Mileage: no records in this period")
        else:
            print(f"  Mileage: {work_miles:,.2f} work / {total_miles:,.2f} total")
        actual = row["actual_vehicle_estimate"]
        print(f"  Allocated vehicle estimate: {money(actual)}")
        if row["gig_gross"] is not None or row["unclassified_gig_count"]:
            print(f"  Estimated gig profit: {money(row['gig_profit_estimate'])}")
        if actual is None:
            print("  Business-use share is unknown because no positive total mileage was recorded.")
        if args.mileage_rate is not None:
            standard = (
                None if work_miles is None or not total_miles
                else (work_miles * args.mileage_rate).quantize(Decimal("0.01"), ROUND_HALF_UP)
            )
            print(f"  Mileage estimate at the supplied rate: {money(standard)}")

    gross = sum(row["paycheck_income"] + row["gig_income"] + row["other_income"] for row in rows)
    print(f"\nHousehold recorded income: {money(gross)}")
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("households", help="list household IDs")
    report = commands.add_parser("report", help="summarize a household over a specific period")
    report.add_argument("--household", type=positive_id, required=True)
    report.add_argument("--start", type=date.fromisoformat, required=True, help="YYYY-MM-DD")
    report.add_argument("--end", type=date.fromisoformat, required=True, help="YYYY-MM-DD, inclusive")
    report.add_argument("--mileage-rate", type=rate_per_mile, help="optional example dollars per mile")
    args = parser.parse_args()
    if args.command == "report" and args.end < args.start:
        parser.error("--end cannot be earlier than --start")
    if not os.environ.get("PGDATABASE"):
        parser.error("set PGDATABASE to the PostgreSQL database you intend to read")

    try:
        with psycopg.connect(connect_timeout=5, row_factory=dict_row) as conn:
            conn.read_only = True
            if args.command == "households":
                show_households(conn)
                return 0
            return 0 if show_report(conn, args) else 1
    except psycopg.Error:
        parser.exit(1, "Database report failed. Check the PostgreSQL connection, schema, and read grants.\n")


if __name__ == "__main__":
    raise SystemExit(main())
