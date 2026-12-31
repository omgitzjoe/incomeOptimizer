"""Read-only, local PostgreSQL reports for Income Optimizer."""

import argparse
from datetime import date
from decimal import Decimal, InvalidOperation
import os
import re

import psycopg
from psycopg.rows import dict_row

from ledger_report import report_rows, time_summary, totals, vehicle_comparison


def positive_id(value: str) -> int:
    number = int(value)
    if not 1 <= number <= 2**63 - 1:
        raise argparse.ArgumentTypeError("household ID must be a positive 64-bit integer")
    return number


def rate_per_mile(value: str) -> Decimal:
    if not re.fullmatch(r"(?:[0-9]{1,3}(?:\.[0-9]{1,4})?|\.[0-9]{1,4})", value):
        raise argparse.ArgumentTypeError("enter a mileage rate with up to four decimal places")
    try:
        rate = Decimal(value)
    except InvalidOperation as exc:
        raise argparse.ArgumentTypeError("enter a decimal amount per mile") from exc
    if not rate.is_finite() or not 0 < rate < 1000:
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
    rows = report_rows(conn, args.household, args.start, args.end, args.mileage_rate)
    if not rows:
        print(f"No people found in household {args.household}.")
        return False

    print(f"Household {args.household} | {args.start} through {args.end} (inclusive)")
    for row in rows:
        print(f"\n{row['person_name']}")
        print(f"  Paychecks: {money(row['paycheck_income'])}")
        print(f"  Self-employment: {money(row['gig_income'])}")
        print(f"  Other income: {money(row['other_income'])}")
        if row["total_miles"] is None:
            print("  Mileage: no records in this period")
        else:
            use = row["business_use_pct"]
            usage = "unknown" if use is None else f"{use}%"
            print(f"  Mileage: {row['work_miles']} work / {row['total_miles']} total ({usage} business use)")
        if row["mileage_missing"]:
            print("  Missing or zero household mileage: $0 vehicle deduction assumed.")
        print(f"  Vehicle Expenses: {money(row['vehicle_expenses'])}")
        print(f"  Business Expenses: {money(row['business_expenses'])}")
        print(f"  Net Income: {money(row['net'])}")

        print(f"  Net self-employment: {money(row['self_employment_net'])}")

    print_totals("Selected period", totals(rows))
    comparison = vehicle_comparison(rows, args.mileage_rate, applied_rate=args.mileage_rate)
    for name, option in comparison.items():
        if option is not None:
            print_totals(f"Compare: {name}", option)
    summary = time_summary(conn, args.household, args.end, args.mileage_rate)
    for item in summary["monthly"]:
        suffix = " (ongoing)" if item["month"] == summary["ongoing_month"] else ""
        print_totals(item["month"] + suffix, item)
    print_totals("Previous month", summary["previous_month"])
    print_totals("Previous 3 months (monthly average)", summary["trailing_average"])
    print_totals("Year-to-date monthly average", summary["year_to_date_average"])
    return True



def print_totals(label, row):
    print(f"{label} | Gross Income: {money(row['gross'])} | "
          f"Business Expenses: {money(row['business_expenses'])} | Net Income: {money(row['net'])}")
    if row["mileage_missing"]:
        print("  Missing or zero household mileage: $0 vehicle deduction assumed.")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("households", help="list household IDs")
    report = commands.add_parser("report", help="summarize a household over a specific period")
    report.add_argument("--household", type=positive_id, required=True)
    report.add_argument("--start", type=date.fromisoformat, required=True, help="YYYY-MM-DD")
    report.add_argument("--end", type=date.fromisoformat, required=True, help="YYYY-MM-DD, inclusive")
    report.add_argument("--mileage-rate", type=rate_per_mile, help="use business mileage instead of actual vehicle expenses, at this rate")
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
