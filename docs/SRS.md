# Software Requirements Specification

Income Optimizer helps households with irregular income prepare and review financial records. Web and native Android share a hosted API. Estimates are not tax advice, benefit applications or eligibility determinations.

## Functional requirements

| ID | Requirement and acceptance |
|---|---|
| AUTH-01–04 | Email/password sign-in; verified signup and reset codes; at least eight password characters; current terms acceptance before ledger access. Optional configured browser OAuth. Isolated recovery and complete sign-out; previous account data and pending requests must clear on account switch. The protected owner preview stays restricted. |
| PRIV-01–03 | Public privacy, terms and deletion pages; confirmed own-account deletion request locks access immediately, retries are idempotent, operator fulfillment is scoped and prevents resurrection. Never claim queued deletion is completed. |
| HOUSE-01 | Save state, household size and member names. Archive/restore non-owner members without deleting records; exclude archived members from active reports and reminders. |
| REC-01–04 | Log W-2, self-employment or other income; vehicle/other business expenses; weekly work and total mileage. Use an actual date (calendar or manual), required saved source/category for income/expenses and optional expense description. Normalize case/whitespace by household/category. One mileage total per person and Monday–Sunday week; work miles ≤ total. Exact decimals; negative amounts represent corrections. |
| REC-05–08 | Warn about probable duplicate expenses and allow intentional confirmation. Weekly source groups are collapsed with totals, counts and empty weeks (13 weeks including current). Expand to inspect/edit/remove specific records. Support Enter submission and refresh after writes. Unchanged uncertain retries reuse the operation ID within the open session; deliberate new records use new IDs. Distinguish a saved record from a failed refresh. |
| REP-01–02 | Calculate gross, net, business-use ratio and self-employment net. Compare actual vehicle expenses and standard mileage without combining deductions. Higher available estimate first; date-aware rate defaults only for verified periods; optional manual rate up to four decimals. Missing/zero household mileage assumes zero vehicle deduction, warns and retains nonvehicle costs. |
| REP-03–04 | Show last month, previous three completed months' average and YTD monthly average; current month marked ongoing. Net highlighted over gross and expense totals; monthly history excludes empty months but retains zero/offsetting entries. Weekly spreadsheet includes per-source/category totals and detailed entries; monthly summary is printable. |
| BEN-01–03 | Overview only: previous full month/current month-to-date adult Medicaid income comparisons, under/over amount or unavailable, source and date. All states/DC selectable; unsupported schedules remain unavailable. Manual comparison doesn't change ledger. Independent monthly status colors and specific review items; dismiss/restore matching review without changing estimates or records. |
| REM-01–02 | Profile supports weekly, biweekly, monthly, quarterly, semiannual or yearly expected income/expense/mileage per member. Sunday checks look back one cadence through Saturday; late records clear warnings; dismiss skips one interval. No required initial date and no fabricated records. |
| UI-01–02 | Four tabs: Overview, Log a record, View History, Profile. Fictional replayable tutorial never writes data. Theme switch on Overview; forms/document links in Profile, no upload vault. |

## Calculation rules

- Gross = paychecks + self-employment + other income. Subtract recorded nonvehicle expenses and exactly one vehicle-method estimate. Do not deduct platform fees a second time.
- Actual method uses pooled household work/total mileage; standard method counts each person's work miles once. Monthly averages use each month's own ratio. Weekly miles belong to their recorded week-ending date; no prorating.
- Default rates: $0.725 Jan–Jun 2026, $0.76 Jul–Dec 2026, $0.765 for 2027, only within verified full periods. Mixed or unverified periods require split ranges or an explicit rate. Preserve historic records.
- Automatic Medicaid comparisons use actual allocated expenses and current saved household settings independent of report filters. Missing income, uncertain losses or unsupported limits may prevent a result. Review dismissal is not a deduction. A comparison is not legal eligibility or a forecast.

## Nonfunctional requirements

| ID | Acceptance |
|---|---|
| SEC-01–03 | Verified HTTPS/TLS; restricted runtime role, enforced household ownership/RLS, cross-origin protection, no secrets or financial records in Git/client, passwords managed by Auth. |
| REL-01–03 | Atomic writes, rollback and idempotency; preserve data through migrations; encrypted recoverable backups and deletion reconciliation. |
| UX-01/PERF-01 | Phone/desktop layouts, accessible actions, actionable errors and bounded pagination. |
| MAINT-01/DEP-01 | Fictional regression suites on PR/main; exact tested source deployment and matching, signed native candidate; physical-device and Play testing separately verified. |

**Out of scope:** independent linked-account invitations/monthly sharing, native push, document storage, direct agency submissions, tax filing and offline synchronization.
