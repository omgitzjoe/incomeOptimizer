# Income Optimizer — Software Design Description (SDD)

**Scope:** Hosted ledger, web and native Android app
**Companion document:** [Software Requirements Specification](SRS.md)

## 1. Architectural overview

Income Optimizer is a web and native Android application built around a PostgreSQL ledger. React Native/Expo written in TypeScript supplies the shared interface. The Android app communicates with the same hosted API as the web interface over HTTPS; it does not use a separate database or offline copy. Python/Flask provides the API. Supabase provides PostgreSQL and account authentication; Vercel hosts the public release and a separate protected owner preview. The local Flask browser and CLI are retained for development and reports, not deployed as public services.

```mermaid
flowchart LR
  B[Desktop / phone browser] --> UI[Expo interface]
  A[Native Android app] --> UI
  UI -->|Sign-in / recovery| AUTH[Supabase Auth]
  UI -->|HTTPS / JSON / bearer token| API[Flask API]
  API -->|Verify session| AUTH
  API -->|Restricted role / TLS| DB[(Supabase PostgreSQL)]
  DB --> JOB[Scheduled Sunday review]
  DEMO[Local browser / CLI / tests] --> LOCAL[(Disposable local PostgreSQL)]
```

The application does not read from the database directly in client code. Server requests revalidate account identity, then execute ledger operations in a transaction. Period totals are derived from ledger records rather than saved as independent editable totals.

## 2. Source layout and responsibilities

| File or directory | Role |
|---|---|
| `frontend/src/App.tsx` | Application shell, selected household, entry form, tab navigation, dashboard refresh and coordination. |
| `frontend/src/AccountGate.tsx` | Auth state, login, signup/recovery, consent and deletion gate; mounts ledger only after authorization. |
| `frontend/src/screenLayout.tsx` | Shared shell and login screen layout and branding. |
| `frontend/src/api.ts`, `auth.ts` | Typed JSON requests and Auth client, memory-only access sessions, optional OAuth callback handling. |
| `frontend/src/ui.tsx`, `CalendarDateField.tsx`, `calendarDates.ts` | Shared theme and controls, keyboard submission, calendar and manual date input. |
| `frontend/src/IncomeSourceField.tsx` | Category-specific saved income and expense source pickers. |
| `frontend/src/WeeklyRecentRecords.tsx`, `RecordEditor.tsx` | Collapsed source/week groups, individual record details and shared exact-record editing. |
| `frontend/src/MonthSummary.tsx`, `WeeklySheet.tsx`, `PrintableMonth*.tsx` | Monthly history, weekly spreadsheet view, and printable monthly report. |
| `frontend/src/Benefits.tsx`, `ProfilePreferences.tsx`, `ExpectedEntries.tsx` | Income-limit comparison, preferences, and recurrence configuration/review. |
| `frontend/src/FirstRunTutorial.tsx`, `DocumentResources.tsx` | Fictional onboarding practice and document guidance. |
| `expo_api.py` | HTTP routes, authentication, preview gating, validation, database access and response mapping. |
| `app.py`, `cloud_auth.py` | Vercel entry point and external session verification. |
| `ledger_records.py` | Shared validation, dashboard queries, and transactional record operations. |
| `web_app.py` | Local-only Flask browser, using the same record operations. |
| `frontend/src/ledgerPresentation.ts` | Shared category definitions and exact-decimal money formatting. |
| `ledger_report.py`, `monthly_details.py`, `monthly_statement.py`, `weekly_sheet.py` | Report calculations, monthly detail/print statements, grouped weekly queries and pages. |
| `medicaid_limits.py`, `medicaid_reference.py`, `benefits_snapshot.py` | Dated income-standard reference and conservative comparison using ledger totals. |
| `entry_reminders.py`, `db/schedule_sunday_reminder_check.sql` | Recurrence and Sunday review logic / scheduled job installer. |
| `db/` | Schema, fictional demo seed and ordered migrations. |
| `python_companion.py` | Local CLI reports using shared calculations. |
| `frontend/app.config.js`, `scripts/sign-android-release.ps1` | Native build variants and owner-local release signing; no private key in CI. |
| `deploy-files.txt` | Exact reviewed hosted source list; local browser, CLI and templates are excluded. |
| `tests/`, `.github/workflows/` | Automated SQL, API, household isolation, dates, UI and bundle checks. |

## 3. Presentation and data flow

### 3.1 Navigation

| View | Content |
|---|---|
| Overview | Medicaid comparison (and optional manual check), expected-entry notices, income summaries, vehicle-method estimates, optional report details, theme switch. |
| Log a record | Compact income/expense/mileage form, then Recent records with income sources, expense sources, or per-person mileage. |
| View History | Expandable monthly totals/records, printable summary, read-only weekly spreadsheet with a summary and optional normalized source/category breakdowns. |
| Profile | Household preferences, member management, recurring entries, tutorial replay, and forms/document resources at the bottom. |

The selected record kind controls the form. Recent activity may be inspected independently; opening a source expands it and positions it below the form without discarding the user's draft. Each expanded source displays weekly totals and counts (13 weeks); individual records load only on opening a populated week, using bounded pages. Historical dates and records are preserved rather than rewritten as weekly totals. A count distinguishes no entries from a net-zero total. Edit/remove actions shared with monthly History operate on specific original record IDs (mileage uses its original person/date).

### 3.2 Record write

```mermaid
sequenceDiagram
  participant U as User
  participant F as Entry form
  participant A as Flask API
  participant D as PostgreSQL
  U->>F: Select category, saved source, actual date, amount
  F->>A: POST (authenticated JSON + operation ID)
  A->>A: Verify account and validate input
  A->>D: Transaction: reserve operation receipt, resolve saved source, check record
  alt Possible duplicate expense
    D-->>A: Matching expense
    A-->>F: 409 review/confirm warning
    F-->>U: Review expense or Save anyway
  else Valid write
    D-->>A: Commit
    A-->>F: Success
    F->>A: Refresh dashboard and grouped activity
    A-->>F: Updated totals
    F-->>U: Saved record + refreshed activity
  end
```

Validation includes a real finite calendar date, category, decimal limits and non-archived person in the household. Income uses a required saved source; expense uses a required saved source (stored in the existing tag field) and optional description. Sources are created independently and can be reused. Backend validation normalizes internal and edge whitespace, then resolves case-insensitively within household/category to the saved spelling. The same normalized identity is used for grouped views and source-based expectations. The restricted hosted runtime must use a registered source even if an older client attempts to bypass the picker.

Mileage checks one combined weekly record per person, ISO week and year; database constraints and transaction locks prevent conflicting concurrent entries. Expense duplicate checks run inside the transaction with household-level write serialization. Repeated submit actions are disabled while a request is active. A confirmed duplicate is allowed to represent a real second expense. Editing an unchanged matching criterion does not manufacture a new duplicate alert.

After successful changes, the client refreshes data instead of guessing updated totals. Tabs, focus and app foreground refresh applicable views. Generation checks prevent a late stale response from overriding later reads or writes. A refresh failure after a committed write is reported separately; the user should refresh instead of blindly submitting again. Record create, update and remove requests from the current client include an operation ID. A pending identity is reused for an unchanged action in the same app session until a definitive result arrives. The server reserves an operation receipt (household, key and SHA-256 canonical action/payload digest) in the same transaction as the mutation. An identical retry replays success without applying another write, even under concurrency; key reuse with different action or content returns a conflict. A failed transaction rolls back the receipt. The receipt does not store raw request content. Old clients without a key remain usable but are not replay-safe, and pending client identities do not survive complete restart; review history before recreating an uncertain draft.

### 3.3 Onboarding

The tutorial is a separate component with local React state. The user selects a fictional paycheck or gig payment, adds a fictional source, logs a sample $120, expands a sample source/week, then reviews a sample monthly total and next steps. It does not call record or source mutation endpoints. The transition opens the real form with the category chosen only if there is no existing draft; the sample source/amount do not transfer. Web browser preferences remember tutorial completion/skipping by account and expose replay in Profile.

## 4. Data model

```mermaid
erDiagram
  HOUSEHOLDS ||--o{ PEOPLE : contains
  HOUSEHOLDS ||--o{ INCOME_SOURCES : lists
  HOUSEHOLDS ||--o{ EXPENSE_TAGS : lists
  HOUSEHOLDS ||--o{ HOUSEHOLD_MEMBERS : reserved_membership
  PEOPLE ||--o{ INCOME_ENTRIES : receives
  PEOPLE ||--o{ EXPENSE_ENTRIES : pays
  PEOPLE ||--o{ MILEAGE_WEEKS : drives
  PEOPLE ||--o{ ENTRY_REMINDERS : expects
```

| Table | Key fields and constraints |
|---|---|
| `households` | Identity ID, name, unique Auth owner UUID in cloud. |
| `people` | Identity ID, household reference, display name, archived status. Archive preserves attached records. |
| `income_entries` | Identity ID, person, actual received date, paycheck/gig/other kind, exact USD amount, source label. Older optional gig breakdown columns are retained for historical compatibility; new records use the reported amount. |
| `expense_entries` | Identity ID, person, actual paid date, vehicle/work kind, exact USD amount, optional supplemental description, saved source in `tag`. Legacy rows can have a null tag. |
| `income_sources`, `expense_tags` | Reusable names, household and category; canonical whitespace and case-insensitive uniqueness per household/category. Historical entries and active expected sources provide choices. |
| `mileage_weeks` | Person, week-ending date, work miles and total miles; one combined total per person/ISO week and year, with valid nonnegative mileage. |
| `entry_reminders` | Person, kind, structured category/source match for income/expense, cadence and lookback/skip state. |
| `household_members` | Reserved membership relationship; it grants no access to any raw ledger record or mutation. Independent invitations and monthly-total-only sharing are not enabled. |
| `record_request_receipts` | Household, opaque operation key, action/payload digest; unique per household/key. Created atomically with the successful write and removed with the household; no raw form values stored. Retention prevents stale replay and grows linearly with successful keyed writes. |
| `preview_acknowledgments`, `benefits_household_setup` | Per-Auth-user notice acceptance (version, timestamp) and chosen household size/state; no automatic eligibility result stored. |

Database migrations retain existing entry identifiers and historical monetary values. The saved-source backfill adds scoped source choices from historical income, explicit expense tags and matching structured reminders. Canonicalization consolidates redundant selector labels and preserves all historical financial and reminder rows. It does not interpret private free-form historical expense descriptions as source labels or rewrite transactions. Historical untagged expense groups remain inspectable and may be corrected with a saved source. New and corrected hosted records must satisfy source selection; older administrative import paths must be managed deliberately. See [README — Run the demo](../README.md#run-the-demo) and [Cloud mode](../README.md#cloud-mode) for ordered setup.

## 5. API and calculation design

The API namespace is `/api/v1`; configured hosted routes require a valid Supabase session. A household route uses its ID, and validates that the authenticated owner may operate on it.

| Route family | Purpose |
|---|---|
| `/account`, `/preview-notice` | Initialize private account ledger and obtain/accept versioned preview notice. |
| `/account/deletion` | Obtain own deletion status or submit a confirmed request when explicitly enabled. Pending accounts cannot load or write their ledger. |
| `/privacy`, `/account-deletion` | Browser-readable policy and instructions; drafts pending launch-specific operator, retention and support details. |
| `/dashboard`, `/households/:id/people` | Report totals, active/archived member data and household operations. |
| `/households/:id/income-sources`, `/households/:id/expense-tags` | Read/add scoped saved labels, returning canonical name. |
| `/households/:id/records/:kind`, `/update`, `/remove` suffixes | Add, edit, or remove exact income/expense/mileage records. |
| `/households/:id/recent-source-weeks` | Source totals across a bounded recent interval; optional category/source/week/offset query for entries. |
| `/households/:id/history/:month`, `/summary`, `/weekly-sheet` | Paged month records, printable statements and weekly spreadsheet with reconciled category/source subtotals (one scoped query) and paged raw entries. |
| `/benefits/household`, `/benefits/medicaid`, `/benefits/medicaid/reference/:state`, `/households/:id/benefits/summary` | Profile statistics, manual/automatic comparisons and state reference. |
| `/households/:id/reminders` (+ `/:reminder/skip`, `/:reminder/remove`) | Read/create recurrence and skip/delete specific rule. |

JSON money uses exact decimal representations. SQL function `income_optimizer.household_report` aggregates the three record families independently by person, then joins their totals. This avoids multiplying income by expenses or mileage rows. Python `ledger_report.calculate_rows` combines active members’ mileage within each report period, then performs method selection and derives net and percentage values. The printable report applies the same calculation within its single SQL snapshot.

Per member and period:

- Gross = paycheck + self-employment + other income.
- Household business-use proportion = combined household work miles / combined household total miles, if total miles are positive. The per-person mileage percentage still describes that person’s recorded mileage.
- Actual method = each member’s recorded vehicle spending × household business-use proportion.
- Mileage method = that member’s recorded work miles × selected rate; never copy shared mileage to another member.
- Business expenses = nonvehicle costs + **one** vehicle estimate.
- Net = gross − business expenses; self-employment net = gig income − business expenses.

Amounts are rounded to cents where allocated. When the household’s total mileage is missing or zero for that period, the reporting layer assumes a $0 vehicle deduction (both methods), without altering stored mileage or expenses. Recorded nonvehicle costs remain in the estimate. Household warnings identify the affected date range or missing months on report totals, monthly averages and statements. Shared mileage is counted exactly once. The pooled actual-expense estimate is not a vehicle-specific tax calculation. The period comparison shows both methods without combining them; the higher estimate appears first rather than making a legal recommendation. Monthly averages compute each month's own business-use share, then average monthly totals.

**Medicaid preview:** `benefits_snapshot.py` independently evaluates the previous full month and current month-to-date. It checks for income records and potentially ambiguous losses, using the same warned zero-vehicle-deduction fallback when mileage is missing. It passes an estimate to `medicaid_limits.py`, which distinguishes dated state dollar tables from federal poverty guideline benchmarks. Reference metrics for all jurisdictions are separate from supported adult-expansion comparisons. Automatic Overview comparisons are not changed by the displayed report date or adjusted mileage rate and cannot establish coverage eligibility. The monthly dashboard history reuses the actual-method period comparison against the current saved state and household size; the recorded-month query independently preserves the explicit income-entry flag. Business-loss responses identify every affected active member by ID and name. The review view uses the existing household-scoped, paginated monthly history endpoint with optional member and self-employment-only income filters, and the shared record editor. The original unresolved status remains for compatibility. A separate conservative comparison excludes unresolved negative member business profits; review items appear independently of the month comparison color. No loss is automatically offset or removed.

**Sunday review:** A rule identifies an individual and kind, and requires a saved category/source for structured income or expense expectations. Matching uses the canonical source identity for the API and Sunday review. The rolling check uses date arithmetic based on the Sunday review; it searches the preceding interval through Saturday, including actual prior records. Month-based intervals clamp to calendar dates. Late records can satisfy an open gap without backdating. Rules can skip one cadence or be removed. The hosted scheduler at 9 a.m. Mountain time stores an aggregate; neither the database nor the APK sends native push notifications. The user sees review prompts in Overview.

## 6. Security, privacy and error handling

- Hosting protection is layered with `create_owner_preview` requiring the configured Auth UUID. Do not assume a public GitHub repository implies public application access.
- Supabase Auth owns passwords, email confirmation/reset and configured provider authentication. Bearer tokens are verified via its user endpoint, not trusted by parsing unverified claims. The browser keeps normal ledger session information in memory; an enabled OAuth flow temporarily stores only its required verifier in session storage.
- Cloud PostgreSQL connections use certificate-verified TLS and the restricted `income_cloud` login. API checks the role and RLS on core tables, sets request identity inside a transaction, and requires the authenticated household owner. Restrictive row-level policies also deny cross-account raw reads, inserts, updates and deletes even when a legacy membership row exists. Saved-source tables have RLS and grants limited to their intended runtime operations.
- Sign-out is noninteractive until the authentication provider settles the request. The app removes old identity-scoped pending actions and rejects stale results.
- Account deletion is a confirmed request and access lock, not an immediate promise of erase. The queue is scoped to the authenticated account; operator-only fulfillment verifies the Auth identity is gone and purges associated active records transactionally. A minimal pseudonymous completion marker prevents stale requests recreating the ledger. See [deletion operations](account-deletion-operations.md) and [privacy checklist](privacy-release-checklist.md). The feature remains disabled on the deployed preview until explicitly configured and rehearsed.
- The public client bundle uses only a project URL/publishable key, not service credentials; secrets, database passwords, personal data, and APK signing keys stay outside GitHub and CI.
- Server rejects cross-origin writes, wrong content types, malformed JSON and unsafe host headers. API response bodies are not cacheable. Invalid inputs use readable errors; possible duplicate expenses return a distinct 409 code; Auth/database service failures are not passed through as raw database errors.
- Profile document resources link to official forms and state agencies. Originals remain with the user in device/private storage; the service has no upload vault. No legal guarantee of confidentiality or immunity is implied.
- The local development browser app/CLI use a trusted operator's local database grant rather than separate household authentication. Demo requires a designated disposable database and local connection. Never expose local development mode on the internet.

Monthly review dismissal is an account-owned preference stored by month and
review type/token. It is not a deduction, balance adjustment or eligibility
decision. Only matching current review items may be dismissed/restored; a
changed loss or new month is a fresh review. The comparison tile and monthly
history colors remain based on the estimate rather than dismissal status.

## 7. Deployment

The protected Vercel preview serves the exported Expo web bundle and Flask API. Supabase is the database/Auth service (not the website host); configuration and database credentials are injected from the host. Email code delivery is Auth-provider configuration, not a separate code path for saving records. Migration scripts run as database owner before deploying a client that depends on them; database/API and browser fixture checks should pass first.

The native store build has package ID `com.incomeoptimizer.app` and uses the explicitly configured stable public API origin. QA builds use `com.incomeoptimizer.buildqa` with a reserved invalid origin. CI produces unsigned AAB/APK artifacts. The owner signs with the existing upload key locally; Google Play signs installations for distribution. The direct APK uses a different signing identity from Play-generated installations. The obsolete browser-launcher prototype is retained only in repository history. See [Android release operations](play-store-release.md). Independent linked-account sharing remains separate work.

## 8. Verification and release

| Requirements | Tests and checks |
|---|---|
| AUTH-01–04, SEC-01–03, PRIV-01–03 | `test_cloud_auth.py`, `test_expo_api.py`, `test_account_deletion.py`, browser form checks, optional `run_real_auth_suite.py`, disposable PostgreSQL isolation, notice/deletion tests, and owner-preview protection check. |
| HOUSE-01, REC-01–08, REL-01–02 | `test_expo_api.py`, `test_web.py`, `test_household_regressions.py`, `browser_smoke.mjs`, `form_submission_smoke.mjs`, `recent_groups_smoke.mjs`, date tests, source/migration checks, `test_release_edges.py`, `test_record_requests.py` and `retry_after_commit_smoke.mjs`. |
| REP-01–04 | `tests/demo_checks.sql`, household regressions, `frontend_dates.test.mjs`, `recent_record_groups.test.mjs`, `printable_month_smoke.mjs`. |
| BEN-01–03 | `test_medicaid_limits.py`, `test_expo_api.py`, browser/first-run checks (no records vs a genuine zero, refresh, navigation), dismissal and restoration under restricted accounts. |
| REM-01–02 | `sunday_reminder_checks.sql`, rolling fixtures/migration checks, `expected_entries_smoke.mjs`. |
| UI-01–02, UX-01, PERF-01 | `first_run_smoke.mjs`, `recent_groups_smoke.mjs`, `browser_smoke.mjs` plus TypeScript and calendar helper checks. |
| MAINT-01, DEP-01 | GitHub Actions PR/main jobs, web and Android bundle export, native bundle, owner-local signing and Play device checks. |

Use [README](../README.md) for setup and commands. Run the database suite on disposable PostgreSQL, not the live ledger. CI runs both synthetic browser sessions that stub Auth and ledger endpoints, and end-to-end browser tests backed by disposable PostgreSQL. For final preview verification, check signed-out protection, configuration and deployment identity, APK signature/version/target URL, then test sign-in and an authorized fictional record through the intended device if possible. Report any steps not verified. Do not mark a production release or full cross-account/device test successful solely on the basis of synthetic fixtures.


### Invite-only production release preparation

The existing owner preview remains independently gated. The optional production
release requires an explicit stable host, a server-only list of up to 30
invited account UUIDs, closed provider signup with confirmed email, account
deletion enabled, and review-complete policy files matching a configured
SHA-256 digest. API requests from different hosts or uninvited identities
are rejected before database operations. Release consent versions are derived
from exact policy bytes; prior owner-preview consent cannot initialize a new
release ledger. Deletion remains accessible before consent for invited users.
No production release is enabled by default. The encrypted backup/restore
rehearsal and current-identity reconciliation gate are documented in
[release operations](release-operations.md).
