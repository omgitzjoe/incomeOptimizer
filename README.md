# Income Optimizer

Track household income, business expenses and mileage; compare estimated income against published adult Medicaid reference levels and print monthly records. This is a planning tool, not an official eligibility determination.

[Live web app](https://income-optimizer-app.vercel.app/) · Android (Google Play testing)

## Start locally

Use Node 22.13+, Python 3.10+ and PostgreSQL 17. Use a disposable local database and fictional data only.

```sh
createdb income_optimizer_demo
psql -X -v ON_ERROR_STOP=1 -d income_optimizer_demo -f db/schema.sql -f db/entry_reminders.sql -f db/sunday_reminder_check.sql -f db/household_person_archive.sql -f db/profile_member_names.sql -f db/income_sources.sql -f db/expense_tags.sql -f db/expected_entry_matching.sql -f db/sunday_rolling_lookback.sql -f db/mileage_vehicle_labels.sql -f db/weekly_mileage_totals.sql
psql -X -v ON_ERROR_STOP=1 -d income_optimizer_demo -f db/demo.sql -f db/income_source_backfill.sql -f db/expense_source_backfill.sql -f db/canonical_saved_sources.sql -f db/record_request_receipts.sql
python -m pip install -r requirements.txt
cd frontend
npm ci
npm run build:web
cd ..
```

Set local PostgreSQL connection variables (including `PGUSER`), then:

```powershell
$env:PGDATABASE = "income_optimizer_demo"
$env:INCOME_EXPO_DEMO = "1"
python expo_api.py
```

Bash: `export PGDATABASE=income_optimizer_demo INCOME_EXPO_DEMO=1`. Open http://127.0.0.1:5051. For Android emulator development, run `npm start -- --android` from `frontend/`; use a compatible Expo Go version. For physical Android, forward ports 5051 and 8081 with `adb reverse tcp:5051 tcp:5051` and `adb reverse tcp:8081 tcp:8081`, set `EXPO_PUBLIC_API_URL=http://127.0.0.1:5051`, and run `npm start -- --localhost`.

Never expose the local API publicly. The old local browser (`python web_app.py`, port 5050) and read-only report CLI (`python python_companion.py --help`) remain development utilities.

## Project guide

- [Requirements (SRS)](docs/SRS.md)
- [Design (SDD)](docs/SDD.md)
- [Tests](tests/README.md)
- [Release, signing and backup operations](docs/release-operations.md)
- [Account deletion runbook](docs/account-deletion-operations.md)

Only authorized maintainers may merge after CI passes. Keep credentials, signing keys, backups and personal records out of Git.
