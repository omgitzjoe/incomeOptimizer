# Software Design Description

## Architecture

```mermaid
flowchart LR
  UI[Expo web / Android] -->|HTTPS JSON + token| API[Flask on Vercel]
  UI -->|Signup / sign-in / reset| AUTH[Supabase Auth]
  API -->|Verify identity| AUTH
  API -->|Restricted role + verified TLS| DB[(Supabase PostgreSQL)]
  DB --> JOB[Sunday recurrence check]
```

The browser and native app share TypeScript components. They never connect directly to the ledger database. The owner preview is independently protected; local development tools are not deployed.

| Source | Responsibility |
|---|---|
| `frontend/src/App.tsx` | Tabs, record draft, dashboard, refresh and navigation |
| `AccountGate.tsx`, `auth.ts`, `api.ts` | Auth session/consent/deletion gate and typed requests |
| `ledgerPresentation.ts`, `screenLayout.tsx`, `ui.tsx` | Category labels, exact currency formatting, shared layout and controls |
| `RecordEditor.tsx`, `IncomeSourceField.tsx`, `WeeklyRecentRecords.tsx` | Shared editing, saved sources and paged weekly entries |
| `MonthSummary.tsx`, `WeeklySheet.tsx`, `PrintableMonth*.tsx` | Reports and printing |
| `Benefits.tsx`, `ExpectedEntries.tsx`, `ProfilePreferences.tsx` | Income comparison, recurring entries and profile |
| `app.py`, `expo_api.py`, `cloud_auth.py`, `runtime_role.py` | Hosting, HTTP routes, session verification and database authorization |
| `ledger_records.py`, `ledger_report.py`, `monthly_details.py`, `monthly_statement.py`, `weekly_sheet.py` | Validation, transactions and report queries |
| `benefits_snapshot.py`, `medicaid_limits.py`, `medicaid_reference.py`, `entry_reminders.py` | Effective-date references, comparisons and Sunday checks |
| `db/`, `tests/`, `.github/workflows/` | Schema, migrations, isolated fixtures, CI |
| `deploy-files.txt`, `frontend/app.config.js`, `scripts/` | Hosted source allowlist, native configuration, owner signing/recovery |
| `web_app.py`, `python_companion.py` | Local-only browser and report CLI |

Frontend paths in the table are relative to `frontend/src/`.

## Data model

```mermaid
erDiagram
  HOUSEHOLDS ||--o{ PEOPLE : contains
  HOUSEHOLDS ||--o{ INCOME_SOURCES : lists
  HOUSEHOLDS ||--o{ EXPENSE_TAGS : lists
  PEOPLE ||--o{ INCOME_ENTRIES : receives
  PEOPLE ||--o{ EXPENSE_ENTRIES : pays
  PEOPLE ||--o{ MILEAGE_WEEKS : drives
  PEOPLE ||--o{ ENTRY_REMINDERS : expects
```

Cloud households have unique Auth owner UUIDs. Archive flags retain people and records. Sources are unique by household, category and normalized label; historic untagged expenses stay readable. Income/expense store original dates and exact decimal amounts; mileage is keyed by person/week. Legacy memberships confer no raw-data access. Account profile holds state/size, versioned consent and review dismissals. Request receipts contain an opaque operation ID and SHA-256 payload digest, not raw financial data. Deletion queue/markers prevent stale authentication or restored records from recreating a deleted ledger.

## Requests and calculations

1. Auth verifies bearer token; the API checks owner and policy/deletion state. Restricted PostgreSQL role and active RLS enforce the same boundary.
2. Validate date, category, saved source and member. Acquire transaction locks for duplicates/mileage; reserve receipt and mutate atomically. Reusing an operation ID with changed content conflicts; identical retry replays success. For ambiguous saves after full restart, inspect history before retrying.
3. Return explicit success/error; refresh dashboard and history from server. Reject stale responses with generation checks. Paginate expanded weekly/monthly entries; don't fetch all detail initially.
4. SQL `household_report` aggregates record families independently, avoiding join multiplication. Python applies pooled work/total ratio to actual vehicle costs, or work miles × rate once. No mileage means zero vehicle deduction, not zero other costs. See [SRS](SRS.md#calculation-rules).
5. Benefits comparison calculates previous/current-month actual costs independently of report filters; flags missing entries and uncertain losses. Dismissal stores matching account/month/type token, not revised totals. Changed loss or new month may reopen an alert. Sunday recurrence looks back through Saturday; no automated ledger writes.

**API** (`/api/v1`): account/notice/deletion; dashboard/household/people; saved sources; records add/update/remove; recent weeks/history/weekly sheet/statement; benefits profile/reference/summary/review; reminders. Public routes: `/`, `/privacy`, `/terms`, `/account-deletion`, `/native-security-check`, `/healthz`, `/readyz`.

## Verification and deployment

Test requirements with fictional records and isolated accounts in [test guide](../tests/README.md). The native fixture has a different package and invalid origin; store package is `com.incomeoptimizer.app`. CI checks exact compiled source and runtime boundaries. [Operations](release-operations.md) covers deployed source, Auth/TLS, owner-local signing and encrypted recovery. No live migrations or policy changes without explicit review.
