# Income Optimizer

Income Optimizer helps households with irregular income track paychecks, self-employment, expenses and mileage, compare estimated net income with published adult Medicaid income references, and prepare printable records. It is a planning tool, not an official benefits eligibility determination.

**Web:** [income-optimizer-app.vercel.app](https://income-optimizer-app.vercel.app/) · **Android:** native Expo app, currently in Google Play testing.

### Architecture at a glance

One TypeScript/Expo interface serves web and Android. Flask verifies account identity and handles API requests; PostgreSQL (Supabase) stores exact financial records and derives reports. Vercel hosts the web bundle and Python API. The application never exposes database credentials to a client.

| Area | Source |
|---|---|
| Web / Android | `frontend/src/` |
| Shared category labels, money display | `frontend/src/ledgerPresentation.ts` |
| API, hosted entry point | `expo_api.py`, `app.py` |
| Records and validation | `ledger_records.py` |
| Calculations and reports | `ledger_report.py`, `monthly_details.py`, `monthly_statement.py`, `weekly_sheet.py` |
| Benefits and recurring checks | `benefits_snapshot.py`, `medicaid_limits.py`, `entry_reminders.py` |
| Schema and migrations | `db/` |
| Hosted source manifest | `deploy-files.txt` (excludes local tools and fixtures) |
| Local-only development tools | `web_app.py`, `python_companion.py` |
| Regression tests | `tests/`, `.github/workflows/` |

Project documentation: [SRS](docs/SRS.md) · [SDD](docs/SDD.md) · [Developer test guide](tests/README.md) · [Operational release and backup guide](docs/release-operations.md) · [Android signing and Play release](docs/play-store-release.md). The old browser-launcher prototype, static coming-soon source and original proposal are preserved in Git history rather than the active tree.

## Quick start (fictional data)

Requirements: Node 22.13+, Python 3.10+, PostgreSQL 17, and a write-capable local PostgreSQL login. Never use the live ledger for development or tests.

From the repository root, create an empty disposable demo database and apply these files in order as its owner:

```sh
createdb income_optimizer_demo
psql -X -v ON_ERROR_STOP=1 -d income_optimizer_demo -f db/schema.sql -f db/entry_reminders.sql -f db/sunday_reminder_check.sql -f db/household_person_archive.sql -f db/profile_member_names.sql -f db/income_sources.sql -f db/expense_tags.sql -f db/expected_entry_matching.sql -f db/sunday_rolling_lookback.sql -f db/mileage_vehicle_labels.sql -f db/weekly_mileage_totals.sql
psql -X -v ON_ERROR_STOP=1 -d income_optimizer_demo -f db/demo.sql -f db/income_source_backfill.sql -f db/expense_source_backfill.sql -f db/canonical_saved_sources.sql -f db/record_request_receipts.sql
python -m pip install -r requirements.txt
cd frontend
npm ci
npm run typecheck
npm run build:web
cd ..
```

Set your local PostgreSQL connection variables, including `PGUSER`, and start the API from the repository root:

```powershell
$env:PGDATABASE = "income_optimizer_demo"
$env:INCOME_EXPO_DEMO = "1"
python expo_api.py
```

On Bash, use `export PGDATABASE=income_optimizer_demo INCOME_EXPO_DEMO=1`. Open **http://127.0.0.1:5051**. The demo permits only local database connections and fictional data; do not expose it to the internet.

### Android development

With the local API running, run `npm start -- --android` from `frontend/` using an Expo Go build compatible with SDK 58. The emulator defaults to `http://10.0.2.2:5051`. For a USB-connected phone, forward the ports and override the API URL:

```powershell
adb reverse tcp:5051 tcp:5051
adb reverse tcp:8081 tcp:8081
$env:EXPO_PUBLIC_API_URL = "http://127.0.0.1:5051"
npm start -- --localhost
```

On Bash, export the override instead. Do not expose the local API on a public/LAN bind. `npm run build:android` exports the JS bundle, not a signed APK. Use the [Play release guide](docs/play-store-release.md) for installable builds.

## Use the app

- **Overview:** current and previous month income benchmarks, previous three-month/YTD averages, actual vs standard mileage comparison, and review notices. Dismiss a reviewed alert without altering records; restore dismissed items if needed.
- **Log a record:** select a saved income or expense source and actual date; add a source once via the dropdown. Review collapsed weekly totals beneath the form, expand to correct individual records. An uncertain save should be checked in history before retrying after app restart.
- **View History:** monthly net/gross/expense totals, detailed weekly spreadsheet, filters and printable summary. A summary is not an official benefits form.
- **Profile:** names, household size/state, member archive/restore, recurring entry expectations, forms/document references and tutorial replay. Documents remain in the user's own storage. Reviewed warnings and recurring dismissals never generate ledger transactions.

For precise calculations and edge cases, see the [requirements](docs/SRS.md) and [design](docs/SDD.md).

## Hosted deployment

See [release operations](docs/release-operations.md) for the cloud configuration, verified TLS, private owner-preview isolation, current public-release gates, encrypted backup and restoration. Keep credentials out of Git. Apply separately reviewed migrations before deploying code that needs them; never rerun a fresh schema on a live database. The checked-in `deploy-files.txt` lists only hosted runtime source, while the full Git checkout retains local development tools and tests.

## Open the browser app

Initialize a PostgreSQL database with the migrations in **Quick start** and install the Python dependencies. For a real personal ledger, use an empty database and **skip** `db/demo.sql`.

Use a dedicated PostgreSQL login, such as `income_app`. In the chosen database, a database owner can grant the browser app the permissions below after creating that login and configuring its local authentication. This login is for a trusted local operator, not a separate login per household.

```sql
GRANT USAGE ON SCHEMA income_optimizer TO income_app;
GRANT SELECT, INSERT ON ALL TABLES IN SCHEMA income_optimizer TO income_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA income_optimizer TO income_app;
GRANT DELETE ON income_optimizer.income_entries, income_optimizer.expense_entries,
    income_optimizer.mileage_weeks TO income_app;
GRANT EXECUTE ON FUNCTION income_optimizer.household_report(bigint, daterange) TO income_app;
GRANT EXECUTE ON FUNCTION income_optimizer.normalize_source(text) TO income_app;
```

Set `PGDATABASE` and `PGUSER` to that database and login, then run:

```sh
python web_app.py
```

Open **http://127.0.0.1:5050** on the same computer. Create a household and add a person; then you can log income, expenses, and weekly mileage. The report filters use inclusive dates. To correct an entry, remove the old record from Recent records and add the replacement. The app only listens on the local computer and intentionally has no account sign-in. Do not expose it on the internet or share this PostgreSQL login.

### Read-only CLI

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

Dates are inclusive; weekly mileage is assigned by the recorded week-ending date, not prorated. Rates and individual business-use rules are described in the [SDD](docs/SDD.md). Reports are for planning, not tax or benefits determinations.

Run the SQL regression checks on the same demo database:

```sh
psql -X -v ON_ERROR_STOP=1 -d income_optimizer_demo -f tests/demo_checks.sql
```

## Verification and release

See [tests/README.md](tests/README.md) for the complete regression suite. GitHub Actions runs PostgreSQL/API/authorization, browser and web/Android compilation checks on reviewed PRs. Native QA builds must also pass before a native release. Never use real household records in fixtures.

Run the focused local checks from the repository root:

```sh
python -m unittest discover -v -s tests -p test_ledger_report.py
python -m unittest discover -v -s tests -p test_deploy_manifest.py
python -m unittest discover -v -s tests -p test_medicaid_limits.py
python tests/run_suite.py
cd frontend
npm run typecheck
node --test ../tests/*.test.mjs ../tests/android_release_config.test.cjs
npm run build:web
npm run build:android
```

For release-specific migration, policy, security and build checks, consult the [public release gates](docs/public-launch-handoff.md), [privacy checklist](docs/privacy-release-checklist.md), [account-deletion operations](docs/account-deletion-operations.md) and [Play release guide](docs/play-store-release.md). Only authorized maintainers may merge. Do not commit financial records, provider secrets, database credentials or signing keys.
