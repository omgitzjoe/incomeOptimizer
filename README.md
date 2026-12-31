# Income Optimizer

A web and Android ledger with a local browser demo and command-line tool that summarizes paychecks, gig income, expenses, and mileage for a household over dates you choose. PostgreSQL stores and aggregates the ledger; the Python API calculates estimates and the shared Expo interface displays them. Use the browser to add records and review reports. The Android launcher opens the same protected web app. The repository contains no personal records or credentials.

Project documentation: [Software Requirements Specification (SRS)](docs/SRS.md) · [Software Design Description (SDD)](docs/SDD.md) · [Developer test guide](tests/README.md).

## Try the Expo frontend (Android and web)

This is the shared TypeScript interface in `frontend/`. It uses the same Flask/PostgreSQL ledger and reports as the original browser app. These steps use the localhost demo and fictional fixtures. See **Cloud mode** for account sign-in.

1. Use **Node 22.13+**, Python and PostgreSQL. Follow **Run the demo** below to create `income_optimizer_demo`, apply the migrations and seed in that section. Install the Python dependencies. Use the same write-capable local PostgreSQL role described under **Open the browser app**.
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

   In Bash, use `export PGDATABASE=income_optimizer_demo INCOME_EXPO_DEMO=1`. Open **http://127.0.0.1:5051**. The 2026 demo report is selected initially. Its mixed-rate period needs a manual estimate or separate date ranges.

### Quick tutorial

An empty ledger offers a short practice walkthrough. Pick a paycheck or gig payment, add a fictional saved source, log a fictional $120, open its recent source/week details, and see how it appears in a monthly summary. Practice never submits a source or record to the ledger. Choose **Replay tutorial** in **Profile** at any time. On the web app and the Android launcher, skipping or finishing is remembered in that browser for the signed-in account.

To run the fictional first-run browser smoke test, build the web frontend without cloud credentials and serve `frontend/dist` on `127.0.0.1:5052`. With Playwright and Chromium installed, run `node tests/first_run_smoke.mjs` from the repository root (`PLAYWRIGHT_MODULE` and `CHROME_BIN` can point to an existing test installation).

### Log a record and recent activity

The compact **Log a record** page includes Recent records directly beneath the form. Choose Recent income, Recent expenses, or Recent mileage to inspect activity without changing your entry draft. Expand a source to bring its grouped activity into view. Recent records summarizes the current and previous 12 Monday–Sunday weeks
through today, independently of report dates. Income and expense sources
(or descriptions for historical untagged expenses) with records in this interval, saved
sources, and active recurring sources start collapsed, with exact totals. Expand a source to see every week's total and
record count, including empty weeks. Expand a populated week to load its
individual records in pages, with editing and removal available. A zero total with entries
is distinct from an empty week. Mileage retains its latest 25 records grouped
by member. Use View History for older records.

If a record save's outcome is uncertain (for example, the connection drops
after committing), retry the same unchanged draft in the open app. It reuses
the operation identity so a committed payment is not added twice. A deliberate
new payment after success has a distinct identity even if its fields match.
Older previews without the operation identity are not protected by this
mechanism. If you restart or reload the app, check Recent records/History
before recreating an uncertain draft; pending identities are memory-only.

### Print a monthly summary

Open **View History → Monthly view**, then select **Printable summary** on a month. Review income by source, recorded expenses, business expenses applied, net income, and recorded mileage. Partial months show the exact date cutoff. The summary is based on records entered in the app, not an official benefits form.

Choose **Print / Save as PDF** to use the browser’s print dialog. No copy is uploaded or kept by the app. On a phone, the browser’s Print option on the summary screen is also available.

### Account sign-in

Use your email and password for routine sign-in. If you originally used a one-time email code and never set a password, choose **Forgot password?** and use the emailed recovery code to set one. Password recovery does not sign you into the ledger. This private Vercel preview still requires Vercel access and the same existing Supabase account; creating additional accounts is disabled there.

For a public release, configure verified SMTP delivery, enable Supabase Confirm email, and set the Confirm signup and Reset password templates to display `{{ .Token }}`. Use the project's configured code length. Signup and password recovery use different verification types.

For hosted web/Android-launcher OAuth, configure Google and/or GitHub in Supabase first and add the **exact HTTPS app origin** (with trailing slash) to the Supabase redirect allowlist. Build with `EXPO_PUBLIC_AUTH_PROVIDERS=google,github` to expose configured buttons. The provider credentials belong in Supabase, never the client bundle. The owner-only app still accepts only its original Supabase user ID; do not create a second owner account. Sign in with ChatGPT requires separate OpenAI client registration and is not enabled.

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

## Cloud mode

Use a dedicated Supabase project with MFA on its owner account. The app has ordinary user sessions and no app-wide administrator role.

1. On an empty project, apply `db/schema.sql` as the database owner. Create a dedicated `income_cloud` login with a unique generated password, no privileged role memberships and no ownership of application objects. Then apply `db/cloud_auth.sql`, `db/ledger_record_updates.sql`, `db/entry_reminders.sql`, `db/sunday_reminder_check.sql`, `db/household_person_archive.sql`, `db/profile_member_names.sql`, `db/income_sources.sql`, `db/expense_tags.sql`, `db/expected_entry_matching.sql`, `db/sunday_rolling_lookback.sql`, `db/mileage_vehicle_labels.sql`, `db/weekly_mileage_totals.sql`, `db/income_source_backfill.sql`, `db/expense_source_backfill.sql`, `db/canonical_saved_sources.sql`, `db/private_household_ownership.sql`, and `db/record_request_receipts.sql` in that order as the database owner. Skip the demo seed. Keep `income_optimizer` out of Supabase's exposed Data API schemas.
2. Enable email confirmation, configure production SMTP, and put `{{ .Token }}` in both the **Confirm signup** and **Reset password** templates so account confirmation and password recovery use codes. Routine sign-in uses email/password. Set the email OTP lifetime to 600 seconds and configure Auth rate limits. Match the project’s Email OTP length with `EXPO_PUBLIC_SUPABASE_EMAIL_CODE_LENGTH` at build time (default: 6; for the UrbanHustler project use 8). Disable anonymous Auth. The app verifies sessions against Supabase Auth and creates the user's private household on first sign-in. Household invites are reserved for a later release.
3. Set the API environment below. Supply the database connection string from your host's secret store, and use the Supabase database CA and a hostname that matches the certificate. Enable SSL enforcement for PostgreSQL in Supabase. The API requires certificate-verified TLS and checks that it is using the restricted role with row-level security active.

   | Variable | Value |
   |---|---|
   | `INCOME_EXPO_CLOUD` | `1` |
   | `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `SUPABASE_PUBLISHABLE_KEY` | Project publishable key |
   | `INCOME_APP_HOST` | Public API/web hostname, without a scheme or port |
   | `INCOME_DATABASE_URL` | Restricted PostgreSQL login connection string |
   | `INCOME_DATABASE_CA` | Path to the database CA certificate |

4. Build the Expo app with `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` set to the same project. Set `EXPO_PUBLIC_API_URL` to the public HTTPS origin for native builds. The web build uses the same origin as its Flask API. Start `python expo_api.py` behind an HTTPS reverse proxy that preserves the public Host header and forwards to loopback port 5051. Cloud sessions currently live in memory; a full app restart or page reload requires signing in again.

### Owner-only persistence test

Use a separate test ledger or the empty project with fictional data only. Do not import old financial records.

1. Build with `EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY=1` in addition to the cloud settings above. This is a user-interface setting, not the access restriction.
2. Set `INCOME_PREVIEW_OWNER_ID` to the UUID of the existing, confirmed Supabase test account. Only store it in the host’s environment, not in Git or the frontend. Start the **owner-preview** factory, not the regular cloud factory. Locally run `waitress-serve --listen=127.0.0.1:5051 --call expo_api:create_owner_preview` behind a private HTTPS proxy preserving the trusted host. A hosted preview should additionally require access at the host before presenting the sign-in page.
3. `/healthz` is liveness only. Verify that signed-out ledger requests get 401 and a different valid account gets 403. Sign in as the owner, first add a fictional gig source, then enter a fictional $20 gig payment, then close the tab and sign in again. Confirm a single $20 entry and remove it. Verify it stays removed after another reload. A real Postgres connection must use the restricted role and certificate verification.

Keep production credentials and data out of GitHub and CI. Legacy household membership does not grant another account access to raw records or writes. Monthly-total sharing and independent account invitations require a separate interface and authorization review. Run the suite locally against a **disposable** PostgreSQL instance with a user allowed to create test databases and roles:

```sh
python tests/run_suite.py
cd frontend
npm ci
npm run typecheck
npm run build:web
npm run build:android
```

GitHub Actions runs these checks on pull requests and pushes to `main`, including the browser suites against mocked services and a disposable real PostgreSQL database. See the developer test guide for commands covering printable reports, retry after commit and other edge cases. Auth is stubbed using fictional accounts. Contributors can fork the repository, open issues, or submit a pull request; only authorized maintainers can merge. Never include personal financial records or credentials in contributions. Before going live, verify code delivery for new and returning users and confirm the hosted database connection works with TLS verification.

## Open the browser app

Initialize a PostgreSQL database with the migrations in **Run the demo** and install the Python dependencies (see **Run the demo** below). For a real personal ledger, use an empty database and **skip** `db/demo.sql`.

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

### Log a gig payment

Use Paycheck (W-2), Self-employment (including gig work), or Other income. In the Expo app, each category has its own required saved source list. Add a new source once and select it for subsequent entries. Whitespace and case variants resolve to one saved label within each category; the migration consolidates redundant choices without rewriting financial records. Dates default to a calendar picker, with an optional manual-entry toggle; weekly summaries preserve the selected actual day. Business expenses also require a saved expense source by category (Vehicle or Other business expense), with an optional description. For self-employment, enter the single amount you want to report after accounting for any withheld fees yourself. Reports use the existing recorded amount for older payments; this update does not rewrite existing records or subtract a platform fee again.

Gross Income is the sum of the three categories. Business Expenses include nonvehicle business costs and **one** vehicle calculation: actual vehicle costs times the combined household business-use percentage, or each recorded work mile times a rate you enter (up to four decimals). Net Income subtracts Business Expenses once. Net self-employment starts from self-employment income instead of total household income. When no active member has positive total mileage for the report period, the estimate assumes a $0 vehicle deduction, keeps recorded nonvehicle business expenses, and shows a household/date-specific warning when self-employment or vehicle spending is recorded. Mileage logged by any active member covers the shared household estimate; don’t record the same miles twice. The app does not resolve which expenses qualify as deductions.

Monthly reports use the end date (or today, whichever is sooner). Overview shows the previous completed month, the prior three completed months’ average, and the year-to-date monthly average. Year to date includes the month in progress. View History lists only months with recorded activity and marks the current month as ongoing when it has records. Explicit zero or offsetting entries still appear; this does not change monthly averages. The monthly averages are calculated from each month’s results. Each month calculates its own household business-use share. In the Expo Overview, actual and mileage-based estimates appear side by side with the larger available estimate first. The comparison defaults to the dated IRS business rate only when the entire selected date range falls within one verified period ($0.725 January–June 2026, $0.76 July–December 2026, or $0.765 January–December 2027). Mixed or unverified dates need a split range or an explicit manual rate. Manual override remains selected until switching back to the dated reference. Weekly miles are not prorated across rate changes; consult daily records for a week spanning a cutover. Overview and history totals continue to use recorded expenses. These are ledger averages, not an eligibility calculation.

For an existing database created before this feature, apply `db/gig_payment_breakdown.sql` once as its owner, after backing it up and before running the updated app. Do not run that upgrade on a fresh database initialized from the updated `db/schema.sql`.

## Run the demo

Use PostgreSQL 17 and Python 3.10 or newer. On a local installation, run these as a PostgreSQL owner account. Start with a new, disposable database.

```sh
createdb income_optimizer_demo
psql -X -v ON_ERROR_STOP=1 -d income_optimizer_demo -f db/schema.sql -f db/entry_reminders.sql -f db/sunday_reminder_check.sql -f db/household_person_archive.sql -f db/profile_member_names.sql -f db/income_sources.sql -f db/expense_tags.sql -f db/expected_entry_matching.sql -f db/sunday_rolling_lookback.sql -f db/mileage_vehicle_labels.sql -f db/weekly_mileage_totals.sql
psql -X -v ON_ERROR_STOP=1 -d income_optimizer_demo -f db/demo.sql -f db/income_source_backfill.sql -f db/expense_source_backfill.sql -f db/canonical_saved_sources.sql -f db/record_request_receipts.sql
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

Both dates are inclusive. The mileage rate selects the business-mileage method instead of actual vehicle costs. Use one rate only for a period to which it applies. Weekly mileage is assigned by week-ending date; it is not prorated across months. Log one combined mileage total per person and week, across all vehicles. Different people can still log the same week. If older records were labeled by vehicle, the migration sums their work and total miles by person and week. Actual-expense estimates use the household’s combined work/total ratio for the period, allocating each vehicle expense only once. Individual mileage is recorded and displayed by member, but shared totals need not be repeated. This pooled estimate may differ from per-vehicle or individual-business tax calculations. Reports are for recordkeeping, not tax or benefits decisions.

Run the SQL regression checks on the same demo database:

```sh
psql -X -v ON_ERROR_STOP=1 -d income_optimizer_demo -f tests/demo_checks.sql
```

## What's in the database

- A **household** groups **people** so a report can combine their records. Removing a person in the Expo app excludes their records from totals, history, and reminders until restored. You can also rename yourself and other members without changing sign-in, as well as set your state and household size for automatic Medicaid estimates. Removing a ledger member does not unlink separate logins.
- **Income entries** store paychecks, gig income, and other income in one table. **Expense entries** store vehicle and other work costs in another. Amounts are exact decimals in USD; negative entries represent corrections or refunds.
- **Mileage weeks** store one work-mile and total-mile summary per person per week-ending date. The database rejects duplicates and impossible totals.
- **Household report** totals each source before combining them. It avoids counting one paycheck multiple times just because the person has multiple expenses, and it can report past years without changing the SQL.

The original proposal is historical. This is a fresh PostgreSQL schema, not an automatic migration of a MySQL database. The Expo owner preview runs on Vercel with Supabase PostgreSQL; the local demo is separate. The local app and CLI let their operators select any household their local database role can read. Cloud mode uses the restricted role and row policies described above.

### Protected Vercel test deployment

1. Use a dedicated personal Vercel project. Confirm **Deployment Protection → Vercel Authentication → Standard Protection** before deployment. Do not connect automatic production deployment or promote this preview. Open the unique deployment URL, not a production or branch alias.
2. Scope all app configuration to **Preview** only. Use the Cloud mode variables above, the owner UUID, `INCOME_VERCEL_PREVIEW=1`, and `INCOME_DATABASE_CA_PEM` containing the Supabase database CA certificate instead of a local CA path. Vercel supplies `VERCEL_URL`; the app derives its allowed hostname from that value. Use the restricted session-pooler PostgreSQL connection and keep its credential in the host’s secret store.
3. Build with the public Supabase URL/key and code length (eight for the current test project). Deploy without `--prod`. Verify a signed-out request to the preview URL hits Vercel’s sign-in wall before any financial data or app secrets are connected. After connecting the test database, repeat the access check and run the fictional $20 test described above. Production URLs do not serve the app.

### Sunday entry check

Opt in under **Profile → Recurring entries** to check a recurring income source,
expense source, or mileage record for a specific household member. Select the
weekly, every-two-weeks, monthly, quarterly, semiannual, or yearly frequency.
No date is required. The first Sunday review looks back one full recurrence
interval, including previously logged records. Month-based lookbacks use
calendar months, clamping to the final day of shorter months. Income
and expense checks require a saved source in the chosen category and match the normalized label; historical untagged expenses can still be recognized by their exact description. The app never writes an expense or
income record in response to a missing-entry warning.

Each Sunday reviews the preceding interval through Saturday. Overview also
recognizes records logged since Sunday, so a late payment can clear the notice
without backdating. Choose **Log record** using the actual date or **Not needed
this time** to pause that expectation for one full interval without changing the
ledger. This is a rolling check for a recent record, not a certification that
every historical payment occurred. Stop an expectation in Profile when it is
no longer needed.

The hosted owner preview runs its background check at **9 a.m. Mountain on Sunday**
against opted-in expected-entry rules, through Saturday. It stores only an
aggregate. Nothing is sent directly by PostgreSQL; native phone push is not
enabled. Without expected-entry rules the check has nothing to compare.

Apply `db/entry_reminders.sql`, `db/sunday_reminder_check.sql`,
`db/household_person_archive.sql`, `db/expense_tags.sql`,
`db/expected_entry_matching.sql`, and `db/sunday_rolling_lookback.sql` in order.
The migrations preserve existing recurrence definitions, enable source/category
and expense-source matching, and convert existing rules to Sunday lookbacks. Install the hosted job
separately with `db/schedule_sunday_reminder_check.sql`. Removed household members
are excluded from the checks until restored.

### Browser smoke test (fictional data only)

Use a freshly seeded disposable demo database. Build the web bundle with no
cloud authentication variables and start the local Expo API on port 5051.
The test adds fictional entries; discard that database afterward.

```sh
npm install --prefix /tmp/income-browser-tools playwright
/tmp/income-browser-tools/node_modules/.bin/playwright install chromium
PLAYWRIGHT_MODULE=/tmp/income-browser-tools/node_modules/playwright node tests/browser_smoke.mjs
```

This checks report controls, cents-only income, history refresh, removal,
document guidance, appearance persistence, delayed Medicaid responses, and four
viewport widths. Run the PostgreSQL/API suite separately.

### Benefits workspace (private preview)

- **Possible duplicate expenses** warn before a matching record is added or an edit creates a match. Choose **Review expense** to keep the draft without saving, or **Save anyway** for two genuine expenses.
- **Business expenses** require a saved source in the Expo app. Vehicle and Other business expense have separate lists. Add the source (for example, Gas) once and select it thereafter. An optional description can explain the individual expense. Sources do not change the calculations, and historical untagged expenses remain visible.
- **View History** expands each month that has records into gross, expense and net bars and the associated income, expense and mileage records. Use **Edit** or **Remove** beside a record, including on later pages. An edit keeps the record attached to the same person. A partial month uses the same cutoff date for amounts and records. The mileage option applies the entered custom rate uniformly; use separate calculations for official rate periods when needed.
- **View History → Spreadsheet view** shows recorded income, costs and mileage by Monday–Sunday week. Switch from Summary to Income sources or Expense categories for individual source columns, category subtotals and exact year totals. Case and whitespace variants share a column; recorded zero amounts remain distinct from missing entries. Filter by year or member and tap a week for its entries. This is a read-only view; no amounts or dates are changed. Costs are raw recorded spending, not an allocated tax deduction.
- **Adult Medicaid income check** compares recorded or manually entered income and a confirmed household size in the 41 expansion jurisdictions. It uses dated state dollar tables where available and labels the [2026 HHS federal poverty guideline](https://www.hhs.gov/guidance/document/2026-federal-poverty-level-standards) benchmark elsewhere. Covered months vary by state. The estimate is not stored.
- **View state income standards** shows the January 2026 KFF/Georgetown survey for all 50 states and DC. It includes [adult and parent standards](https://www.kff.org/affordable-care-act/state-indicator/medicaid-income-eligibility-limits-for-adults-as-a-percent-of-the-federal-poverty-level/), [pregnancy coverage](https://www.kff.org/affordable-care-act/state-indicator/medicaid-and-chip-income-eligibility-limits-for-pregnant-women-as-a-percent-of-the-federal-poverty-level/), and [children’s Medicaid and CHIP](https://www.kff.org/affordable-care-act/state-indicator/medicaid-and-chip-income-eligibility-limits-for-children-as-a-percent-of-the-federal-poverty-level/). Use the linked survey notes and state agency for program-specific rules and updates.
- For the owner preview, apply `db/preview_consent.sql` to the intended cloud project once, and apply `db/benefits_household_state.sql`, then enable `INCOME_PREVIEW_CONSENT=1` for the preview only. The API then records explicit acceptance of a versioned preview notice before dashboard or benefits use. It also enables saving the state and Medicaid household size (not the estimate). All states and DC can be chosen. A comparison is available for supported adult expansion states and months. A privacy notice and counsel-reviewed terms should precede any public release. See [privacy and release checklist](docs/privacy-release-checklist.md), [terms draft](docs/terms-release-draft.md), and [account deletion operations](docs/account-deletion-operations.md). The staged deletion-request feature is disabled unless `INCOME_ACCOUNT_DELETION=1` and its cloud migration and fulfillment workflow have been verified; do not enable it on the owner preview merely to demonstrate deletion. See [invite-only release and recovery operations](docs/release-operations.md) for the separate, fail-closed release mode and encrypted backup rehearsal. Public enrollment is not enabled.
- **Profile → Forms and documents** links to official forms and state agencies. Store your originals on your device or in private storage you control. The app does not take uploads or send files to agencies.

After saving state and household size, Overview compares the previous full calendar month and the current calendar month to date using recorded household income, net of recorded work costs and the calculated business share of actual vehicle costs. Missing income records, ambiguous business losses, or unverified schedules do not produce an under-limit result. Missing or zero mileage across the household for that month instead assumes a $0 vehicle deduction and displays a warning. A separate member’s business loss still requires review. Tap the review item beneath the monthly comparison to open the affected month and member’s business expenses and self-employment income, with edit and missing-income logging actions. Accurate losses need not be edited. Monthly history highlights under-benchmark (green), at-limit/no estimate (orange), and over-benchmark (red) using the current state and household-size settings and actual-expense estimate. A conservative comparison excludes unresolved business-loss offsets, while reviewable items remain separate. The report's custom mileage rate and dates do not change the automatic comparisons. A separate manual comparison remains available and is never saved. These are ledger estimates, not eligibility or income forecasts.

Overview keeps both Medicaid periods side by side. Select a tile to see the estimate, limit, cutoff and source. A light/dark control at the bottom remembers this browser’s preference without storing ledger or account data there.
