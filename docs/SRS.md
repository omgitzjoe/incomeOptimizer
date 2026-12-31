# Income Optimizer — Software Requirements Specification (SRS)

**Scope:** Hosted ledger, web and native Android app
**Status:** Implementation baseline; public web and Android internal testing
**Companion document:** [Software Design Description](SDD.md)

## 1. Purpose and scope

Income Optimizer helps people with varied incomes, including wage earners and gig workers, keep track of money received, business expenses, and mileage. It gives households a useful record of income and an estimate of income against available adult Medicaid standards. It is a recordkeeping and planning tool, not a benefits application, tax return, or eligibility determination.

The hosted experience is the Expo web application and native Android app using the same secure API. A separate local demo, local Flask browser app and command-line report utility support development and experimentation.

## 2. Users and access

- **Ledger owner:** signs in to a private household ledger, manages its members and their entries, and reviews combined and person-level totals.
- **Household member:** a named person in that ledger, not necessarily a separate account. The owner may add, rename, archive, and restore other members.
- **Maintainer:** tests fictional fixtures and deploys approved code using restricted configuration.

The separate owner preview remains restricted by both hosting and account checks. The public release requires verified email, current terms acceptance and private account authorization. Independent account invitations and monthly-total-only sharing between linked accounts are desired future capabilities, not available preview features. A named ledger member does not have separate login credentials by virtue of being added to a household.

## 3. Functional requirements

| ID | Requirement | Acceptance condition |
|---|---|---|
| AUTH-01 | Support email/password sign-in and account recovery through Supabase Auth. | A valid account can enter; invalid credentials or an expired session do not reveal ledger data. The recovery UI uses a separate session to change the password and returns to ordinary sign-in. The backend still recognizes authenticated provider sessions; possession of a valid recovery token is sensitive. |
| AUTH-02 | Support confirmation codes on signup when enabled and password reset; require at least eight characters for a new password. | Verification uses the configured code length and the appropriate confirmation or recovery flow. Google/GitHub sign-in is exposed only when configured; signup is disabled in the owner preview. |
| AUTH-03 | Restrict preview access and require acceptance of a versioned preview notice where configured. | An unauthenticated user receives no ledger data; another authenticated user is denied; configured notice acceptance is checked server-side. |
| AUTH-04 | Complete sign-out before permitting another sign-in. | Form cannot accept input or submit until sign-out settles; switching identities clears previous ledger and pending request state. |
| PRIV-01 | Offer an accurate public privacy notice and browser-accessible account-deletion guidance once release configuration is verified. | The policy accurately identifies operator, data categories, processors, purposes, retention, security practices, deletion and contact; the draft is not published until reviewed and finalized. |
| PRIV-02 | Enable an authenticated own-account deletion request, only after the operator workflow is configured and tested. | Exact typed confirmation is required; retries produce one request; pending status locks ledger access and does not claim deletion is complete. Requests for one identity never alter other users. |
| PRIV-03 | Fulfill verified deletion requests via a scoped, operator-only process. | Authorized operator verifies the request and Auth/retired storage removal, then purges active associated data and verifies completion; stale requests cannot recreate a deleted ledger. Security marker and backup/log retention follow the documented policy. |
| HOUSE-01 | Manage household profile, state, household size and member display names. | Profile changes persist; removing a non-owner ledger member excludes their existing records from active reports and reminders without deleting them. Restoring the member reverses that exclusion. |
| REC-01 | Provide one compact Log a record page for income, business expense and mileage. | The form includes member, category, actual date and category-specific fields. Calendar selection is the default, with manual entry available. The same page contains Recent records immediately beneath the form. |
| REC-02 | Require reusable income sources by category (Paycheck, Self-employment, Other). | A user selects a saved source or adds it first; an unknown source is rejected by the hosted API. Whitespace and case variants resolve to one saved label within a category. Other income supports one-time forms of income by saving a suitable source. |
| REC-03 | Require reusable expense sources by category (Vehicle, Other business expense). | The source is saved separately and selected, rather than typed as an unregistered description. Whitespace and case variants resolve to one saved label within a category. An optional description supplements the source. Unspecified historical sources remain readable; editing a legacy untagged expense requires a saved source. |
| REC-04 | Record actual monetary amounts and work/total mileage without tracking individual vehicles. | USD amounts are stored as decimals; corrections/refunds may be negative. Mileage is one combined record per person per Monday–Sunday week. Work miles cannot exceed total miles. A different person may record the same week. |
| REC-05 | Warn of a possible duplicate expense. | If a new or edited expense matches an existing date, amount and relevant label criteria, the application shows a review or save-anyway choice. Reviewing does not write the record. An explicitly confirmed distinct expense remains possible. |
| REC-06 | Show recent activity grouped by saved income or expense source and week, collapsed initially. | Source groups show totals and counts; opening a source brings it into view beneath logging. The current and previous 12 weeks include explicit empty weeks. Opening a populated week reveals its individual records, with paging as needed. Mileage is grouped by person. |
| REC-07 | Allow correction and removal of individual records without replacing unrelated records. | A record can be selected from Recent records or monthly history, edited with normal validation, or removed after confirmation. The change applies only to the selected entry, and relevant totals refresh. |
| REC-08 | Submit forms with the primary submit button or supported Enter/keyboard action; immediately refresh data after a completed write. | Invalid forms cannot submit. Repeating Enter while a request is active does not submit twice. Retrying an unchanged record action in the open app after an ambiguous response uses the same operation ID; a deliberate new action receives a new ID. A failed refresh after a successful save is identified as such, rather than asking the user to repeat the write. |
| REP-01 | Calculate gross income, business expenses, net income, self-employment net and business-use percentage. | Gross combines the three income categories. Reports allocate recorded actual vehicle expenses using combined household work/total miles, or calculate a standard-mileage estimate counting each logged work mile once; they never combine both vehicle methods. Without positive household mileage for a period, the vehicle deduction is $0, other recorded business expenses still count, and a household/date-specific warning appears for self-employment or vehicle spending. A valid mileage record by another active member covers shared household mileage without duplicate entries. |
| REP-02 | Compare vehicle deduction estimates automatically. | Overview orders the available estimates by larger vehicle deduction first. A dated IRS reference selects $0.725 January–June 2026, $0.76 July–December 2026, or $0.765 January–December 2027 only for a report wholly within that period. Mixed/unverified periods need user input or separate ranges. The user-editable comparison rate (up to four decimals) remains a manual override until reset; weekly records are never prorated. |
| REP-03 | Show previous completed month, previous three completed months' average and year-to-date monthly average. | Current partial periods are marked; monthly History excludes months with no records but retains months with explicit zero/offsetting entries. Empty months still count in period averages. |
| REP-04 | Let users inspect monthly totals and read-only weekly spreadsheet summaries. | History expands months into associated records, and spreadsheet view filters by year/member, with income source and expense category/tag detail columns and year totals. Monthly statements show actual income/cost/mileage records and date cutoff, printable or savable as PDF via the browser. Collapsed monthly history emphasizes net income above gross and expenses, and labels income benchmark status with green (under), orange (no estimate or at limit), or red (over), using current saved household settings. A separate business-loss review item opens the affected month and member’s self-employment income and business costs, with edit and add-income actions; it never changes records automatically. |
| BEN-01 | Compare last month and current month-to-date income against applicable adult Medicaid income standards. | One expandable pair of comparison tiles is visible on Overview only. It reports amount under/over or insufficient information and labels the effective date, source, and published-state vs federal-benchmark basis. It does not interpret missing income as zero or infer eligibility. |
| BEN-02 | Permit a separate manual income comparison and access to state-reference metrics. | All 50 states and DC are selectable. Adult-expansion estimates are limited to supported jurisdictions/months; unsupported data remains unavailable. A manual comparison does not modify ledger totals. |
| BEN-03 | Let an account dismiss and restore reviewed monthly alerts without writing ledger records. | Dismissal persists for that account and matching review token; restore reopens it. New months and changed business-loss details may require new review. Benchmark colors and amounts stay independent of dismissal. |
| REM-01 | Define recurring expected income, expense or mileage records for individual household members. | Profile accepts weekly, every two weeks, monthly, every three months, every six months or yearly expectations without requiring a due date. Income and expense rules require a saved source in the chosen category, using the same canonical label for review and Sunday matching. |
| REM-02 | Check opted-in expected entries on Sunday. | Review looks back one cadence through Saturday using real dates, including previously logged records. Later real records can clear a notice. “Not needed this time” skips one interval without creating fictitious records. Native push is not part of this preview. |
| UI-01 | Provide a short, fictional first-use tutorial and replay in Profile. | Practice covers source selection, logging a fictional payment, opening source/week details, and reviewing summaries. It performs no source or financial mutations and opens the real entry form without sample amounts. |
| UI-02 | Keep navigation focused and documentation guidance accessible. | Tabs are Overview, Log a record, View History and Profile; guidance and official form links appear at the bottom of Profile. There is no upload vault. Light/dark preference is available from Overview. |

## 4. Calculation and data rules

- Record the amount the user intends to report. Platform payment fees are not subtracted a second time.
- Weekly mileage is attributed to its recorded week-ending date for monthly calculations; income and expense retain the actual day selected.
- A period uses inclusive start/end dates. Actual vehicle expenditure is allocated per person using their business-use percentage in that period.
- Standard-mileage estimate uses business miles multiplied by a chosen rate. A user must decide which costs and method are legally applicable; the app's ordering is only a comparison of estimates.
- The previous-three-month average uses three completed months; year-to-date includes the current period through the report cutoff. Period averages use monthly calculations, not one annual business-use percentage.
- Medicaid automatic comparison uses the household's recorded prior-month and current-month totals with actual allocated business costs, independently of custom report dates and mileage-rate selection. The tool cannot guarantee that recorded entries include every legally countable source. Missing income records, unsupported limits and uncertain loss treatment can prevent a meaningful comparison. Missing mileage instead uses the zero-vehicle-deduction assumption and a visible caution.
- Recurrence gaps are prompts to review a ledger, not proof that a payment happened or was missed.

## 5. Nonfunctional requirements

| ID | Requirement | Verification |
|---|---|---|
| SEC-01 | Keep credentials, personal financial data and signing keys out of the repository, test fixtures and client bundles. Use a restricted database role and verified TLS in cloud mode. | Configuration review, signed-out and unauthorized account tests, row-level security tests. |
| SEC-02 | Authenticate API access and enforce household ownership at both API and database boundaries; legacy membership does not grant private record access. | Stubbed Auth tests and disposable PostgreSQL isolation tests; reject cross-origin writes. |
| SEC-03 | Passwords are managed by Supabase Auth; the ledger neither stores nor logs them. No document uploads or file storage. | Review Auth integration and API routes. |
| REL-01 | Writes use the database transaction boundary; validation and duplicate safeguards must not silently corrupt or repeat a completed operation. | Tests of rollback, committed-but-lost responses, concurrent retries, different-payload conflict, edit/delete replay, source validation and refresh behavior. Older previews and retries after a complete restart require manual history review. |
| REL-02 | Migrations preserve monetary amounts, dates, people and valid historical records while adding reusable source choices. | Compare pre/post fixture data and verify permissions and constraints. |
| UX-01 | Support phone and desktop browser layouts, actionable errors, accessible buttons/inputs and minimal visual clutter. | Browser tests at narrow and wide widths including date selection, form submission, source/week expansion and tutorial. No universal accessibility certification is claimed. |
| PERF-01 | Keep initial recent activity compact; fetch individual populated-week and monthly records in bounded pages rather than materializing all transaction detail at once. | API and browser paging tests. |
| MAINT-01 | Maintain reproducible tests with fictional data and CI for PRs and main updates. | Database/API suite, TypeScript checks, web/Android bundle builds and scripted browser regressions. |
| DEP-01 | The native Android and web app use the same hosted HTTPS API and support email/password sign-in. | Verify package ID, signing identity, supported SDK, intended stable API origin and account isolation. |

## 6. Release acceptance and exclusions

Before a preview release, run the regression suites in [SDD §8](SDD.md#8-verification-and-release), review migration effects against disposable records, verify protected hosted access and build and verify the current native release candidate for Android changes. Account isolation tests use fixtures; a signed-in device smoke test is a separate release check.

Out of scope for the current implementation: independent linked-household invites, native phone push, document storage or transmission, integration with benefits agencies, tax filing, automatic determination of Medicaid eligibility, and offline synchronization. Public web distribution requires reviewed policies, verified email delivery, deletion and recovery procedures, hosted security configuration and release checks. Google Play production access requires additional testing and approval. The private preview remains restricted.


### Release acceptance criteria

| ID | Requirement | Acceptance |
|---|---|---|
| REL-01 | No public enrollment by default. | Only explicitly configured, invited Auth UUIDs may access the separate release. Uninvited accounts are rejected before ledger access. |
| REL-02 | Reviewed versioned release policy and deletion guidance. | Exact reviewed policy bytes determine consent version; draft/mismatched policies prevent activation. Current consent precedes ledger initialization; deletion requests remain accessible to invited users. |
| REL-03 | Safe recoverability without deleted-account resurrection. | A backup is encrypted directly; restoration is restricted to a disposable local database. Current independent Auth/deletion snapshot gate rejects stale or blocked accounts and missing deletion markers. Actual operator-approved storage, retention and hosted verification remain prerequisites. |
