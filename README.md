# Income Optimizer

A local browser app and command-line tool that summarizes paychecks, gig income, expenses, and mileage for a household over dates you choose. PostgreSQL does the math; Python displays the results. Use the browser to add records and review reports. The repository contains no personal records or credentials.

## Try the Expo frontend (Android and web)

This is the shared TypeScript interface in `frontend/`. It uses the same Flask/PostgreSQL ledger and reports as the original browser app. No sign-in or public deployment yet: use only the fictional fixtures and keep the API bound to localhost.

1. Use **Node 22.13+**, Python and PostgreSQL. Follow **Run the demo** below to create `income_optimizer_demo`, apply `db/schema.sql` and load `db/demo.sql`. Install the Python dependencies. Use the same write-capable local PostgreSQL role described under **Open the browser app**.
2. Build the web bundle from the repository root:

   ```sh
   cd frontend
   npm ci
   npm run typecheck
   npm run build:web
   cd ..
   ```

3. Set your local `PGDATABASE`, `PGUSER` and other PostgreSQL connection variables as needed. The Expo demo rejects nonlocal database hosts. Then start the local API and website together:

   ```powershell
   $env:PGDATABASE = "income_optimizer_demo"
   $env:INCOME_EXPO_DEMO = "1"
   python expo_api.py
   ```

   In Bash, use `export PGDATABASE=income_optimizer_demo INCOME_EXPO_DEMO=1`. Open **http://127.0.0.1:5051**. The 2026 demo report is selected initially, and a rate of `0.50` demonstrates the optional mileage comparison.

### Android development preview

Keep the local API running. For an Android Studio emulator, run `npm start -- --android` from `frontend/`, using an Expo Go build compatible with SDK 58. The default API address on Android is the emulator's host alias, `http://10.0.2.2:5051`.

For a USB-connected Android phone with USB debugging enabled, forward both local ports while it is connected:

```powershell
adb reverse tcp:5051 tcp:5051
adb reverse tcp:8081 tcp:8081
$env:EXPO_PUBLIC_API_URL = "http://127.0.0.1:5051"
npm start -- --localhost
```

Open the local Expo Go development URL on the connected phone. In Bash, set the API URL with `export EXPO_PUBLIC_API_URL=http://127.0.0.1:5051`. Do not switch the Flask demo to a public or LAN bind to make the phone connect. `npm run build:android` exports the Android JavaScript bundle for verification; it does not produce an APK.

## Open the browser app

Initialize a PostgreSQL database with `db/schema.sql` and install the Python dependencies (see **Run the demo** below). For a real personal ledger, use an empty database and **skip** `db/demo.sql`.

Use a dedicated PostgreSQL login, such as `income_app`. In the chosen database, a database owner can grant the browser app the permissions below after creating that login and configuring its local authentication. This login is for a trusted local operator, not a separate login per household.

```sql
GRANT USAGE ON SCHEMA income_optimizer TO income_app;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA income_optimizer TO income_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA income_optimizer TO income_app;
GRANT DELETE ON income_optimizer.income_entries, income_optimizer.expense_entries,
    income_optimizer.mileage_weeks TO income_app;
GRANT EXECUTE ON FUNCTION income_optimizer.household_report(bigint, daterange) TO income_app;
```

Set `PGDATABASE` and `PGUSER` to that database and login, then run:

```sh
python web_app.py
```

Open **http://127.0.0.1:5050** on the same computer. Create a household and add a person; then you can log income, expenses, and weekly mileage. The report filters use inclusive dates. To correct an entry, remove the old record from Recent records and add the replacement. The app only listens on the local computer and intentionally has no account sign-in. Do not expose it on the internet or share this PostgreSQL login.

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

The original proposal is historical. This is a fresh PostgreSQL schema, not an automatic migration of a MySQL database. It has not been deployed. The local app and CLI let their operators select any household the database role can read. Before hosting it for separate users, add authenticated household membership, enforce access at the API and database, and verify cross-household denial with separate accounts.
