# Income Optimizer

A Python command-line prototype for combining paychecks, gig income, expenses, and mileage. MySQL views calculate the reports; the CLI reads and displays them.

## Run the demo

1. On MySQL 8.4, create a new, empty database named `income_optimizer_demo`. Do not point the demo at a database with real data.
2. In the MySQL client or Workbench, select that database. Run `IncomeOpt_schema.sql` once to create tables and views, then run `IncomeOpt_data.sql` once to load fictional records. The schema does not contain data or drop anything. Example from a shell with the MySQL client:

   ```sh
   mysql -u YOUR_SETUP_USER -p income_optimizer_demo < IncomeOpt_schema.sql
   mysql -u YOUR_SETUP_USER -p income_optimizer_demo < IncomeOpt_data.sql
   ```

3. Install the Python driver with `python -m pip install -r requirements.txt`. Set `DB_NAME` to `income_optimizer_demo` and provide `DB_USER` and `DB_PASSWORD` **locally**, not in GitHub. Use a non-admin account with read access to the demo tables and views. `DB_HOST` defaults to `127.0.0.1`; `DB_PORT` defaults to `3306`.
4. Run `python python_companion.py`. Start with demo users 1 and 2. User 1 has multiple income and mileage records; user 2 has expenses but no mileage. The sample dates follow the SQL server's current year.

The reports cover the current calendar year. The mileage rate and Medicaid threshold comparison are prototype examples, not current tax rules or benefits determinations. Do not use this demo for tax filing or eligibility decisions.

## Database choice

**Keep MySQL for the local prototype; choose managed PostgreSQL for a hosted, multi-user version.** Both can handle relational records, exact decimal amounts, and SQL reports. A database switch alone won't make reports faster. PostgreSQL's built-in [row-level security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) is the main difference here: it can add a database-level guard against one household seeing another's financial records. The current CLI lets its operator pick any user ID and is **not** a multi-user security boundary.

Before a hosted launch:

- Put a service with authentication in front of the database. Model households and memberships separately, restrict all records by household, and test the policies through a non-owner application role.
- Accept an explicit reporting date range and keep money in exact decimal columns. Index frequently queried owner/date fields and measure the reports on realistic synthetic data before adding caches or summary tables.
- Port and compare the views with the same fictional cases before switching drivers. Replace example mileage and benefit assumptions with documented, effective-dated rules before using either feature beyond demos.
- Keep production data and database credentials out of Git. Use a deployment secret store, restrict access, and test backup restores.
