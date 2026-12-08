# Income Optimizer

A local command-line tool that summarizes paychecks, gig income, expenses, and mileage for a household over dates you choose. PostgreSQL does the math; Python displays the results. The repository contains no personal records or credentials.

## Run the demo

Use PostgreSQL 17 and Python 3.10 or newer. On a local installation, run these as a PostgreSQL owner account. Start with a new, disposable database.

```sh
createdb income_optimizer_demo
psql -X -v ON_ERROR_STOP=1 -d income_optimizer_demo -f db/schema.sql
psql -X -v ON_ERROR_STOP=1 -d income_optimizer_demo -f db/demo.sql
python -m pip install -r requirements.txt
```

For the CLI, use a PostgreSQL login with read access. For example, create a dedicated login as a database administrator, configure its authentication locally, and give it only these permissions in the demo database:

```sql
GRANT USAGE ON SCHEMA income_optimizer TO income_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA income_optimizer TO income_reader;
GRANT EXECUTE ON FUNCTION income_optimizer.household_report(bigint, daterange) TO income_reader;
```

Set `PGDATABASE=income_optimizer_demo` and `PGUSER=income_reader` in your terminal (on PowerShell, use `$env:PGDATABASE = "income_optimizer_demo"`, and similarly for `PGUSER`). Set `PGHOST` and `PGPORT` if needed. Use your local PostgreSQL authentication or an untracked password file, not a value committed to GitHub.

```sh
python python_companion.py households
python python_companion.py report --household 1 --start 2026-01-01 --end 2026-12-31 --mileage-rate 0.50
```

Both dates are inclusive. The optional mileage rate is an input for comparison, not an official rate. The vehicle calculation pools vehicle costs and mileage per person; it does not track separate vehicles. Weekly mileage is counted by week-ending date; a report that cuts through a week does not prorate that week. If vehicle spending exists but total mileage is missing or zero, the allocated vehicle and resulting net gig estimates are shown as unavailable rather than guessed. Nonvehicle spending is reported separately. The prototype no longer estimates Medicaid eligibility; the original calculation did not implement actual program rules. These reports are for recordkeeping, not tax calculations or benefits decisions.

Run the SQL regression checks on the same demo database:

```sh
psql -X -v ON_ERROR_STOP=1 -d income_optimizer_demo -f tests/demo_checks.sql
```

## What's in the database

- A **household** groups **people** so a report can combine their records.
- **Income entries** store paychecks, gig income, and other income in one table. **Expense entries** store vehicle and other work costs in another. Amounts are exact decimals in USD; negative entries represent corrections or refunds.
- **Mileage weeks** store one work-mile and total-mile summary per person per week-ending date. The database rejects duplicates and impossible totals.
- **Household report** totals each source before combining them. It avoids counting one paycheck multiple times just because the person has multiple expenses, and it can report past years without changing the SQL.

The original proposal is historical. This is a fresh PostgreSQL schema, not an automatic migration of a MySQL database. It has not been deployed. The local CLI lets its operator select any household the database role can read. Before hosting it for separate users, add authenticated household membership, enforce access at the API and database, and verify cross-household denial with separate accounts.
