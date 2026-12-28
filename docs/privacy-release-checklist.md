# Privacy and account-deletion release checklist

**Release candidate, not a legal opinion or a declaration submitted to Google Play.** Reviewed 2026-12-28 against deployed source commit `4f7f542129fa0053b57a5730b639cdd42fe0083f` and planned deletion-request implementation. No live user records or credentials were inspected for this review.

The two static pages are `/privacy` and `/account-deletion`. Both are drafts until the operational policy items below are confirmed. They should be publicly readable at a stable HTTPS website when the app launches, even if the ledger itself requires sign-in. A protected Vercel preview is **not** a valid public policy URL. Do not publish a placeholder, a nonfunctional deletion link or an unlocked deletion endpoint while the provider/operator workflow is untested.

## Evidence-based data inventory

| Data or behavior | Existing implementation / evidence | Why needed |
|---|---|---|
| Account email, identifier, verification, password credentials; optional OAuth | `frontend/src/auth.ts`, `App.tsx` account gate, `cloud_auth.py`. Supabase Auth owns account credentials; app backend verifies a bearer with its user endpoint. Login provider options depend on release configuration. | Create, verify, maintain and recover accounts. |
| Household/member names or labels, archive status, ledger records | `db/schema.sql`, `db/cloud_auth.sql`, `expo_api.py`; income source and category, amounts, dates, expense notes/tags, weekly work/total miles. | Personal ledger and reports. |
| State and household size | `db/benefits_household_state.sql`, `db/preview_consent.sql`, `expo_api.py` benefits endpoints. | Voluntarily configured comparison against published reference. No precise location access. |
| Benefits reference and manual income check | `medicaid_reference.py`, `medicaid_limits.py`, `benefits_snapshot.py`, `frontend/src/Benefits.tsx`. Comparison computed from configured and financial values; no persisted actual Medicaid eligibility record. | Informational estimate, not tax, health or benefits adjudication. |
| Sources/tags and expected entries | `db/income_sources.sql`, `db/expense_tags.sql`, `db/entry_reminders.sql`, `db/sunday_reminder_check.sql`, `db/sunday_rolling_lookback.sql`. Scheduled review stores aggregate count and date. | Organize records and expected-entry review. No native push service currently. |
| Record-write receipt | `db/record_request_receipts.sql`; opaque key and digest of canonical action/payload; household foreign key. | Retry protection, without storing raw submission separately. |
| Acknowledgment and deletion requests | `db/preview_consent.sql`; planned authenticated request and operator-only fulfillment; pseudonymous account UUID digest + timestamp prevent reinstating deleted account. Treat the digest as pseudonymous, not anonymous. | Explicit notice and privacy-request management. |
| Browser state | `frontend/src/auth.ts` memory storage for session, session storage for optional OAuth verifier; `ui.tsx` local theme preference; `App.tsx` account-specific tutorial preference. No native SQLite or file vault. | Session handling, appearance and onboarding. |
| Printed copies / external forms | `PrintableMonth.web.tsx`, `DocumentResources.tsx`, SDD. Device/browser prints or saves local PDF. Links to state sites. | User-controlled records and resources. |
| Former documents feature | `db/retire_benefits_document_storage.sql` disables new/changed uploads under old policies but deliberately leaves existing files intact. | Parent release audit checked the existing retired bucket read-only on 2026-12-28: private, zero objects; no document contents accessed. Retest inventory and ownership before release and deletion fulfillment. |
| Platform/email operational records | Vercel hosting in `app.py` and `vercel.json`; Supabase Auth/DB; configured Resend delivery (not an app-package dependency). | Service delivery, troubleshooting/security, verification and reset email. Confirm actual hosting, Auth and SMTP configuration, logging/drains/backups and access control. |

No payment processing, bank-link integration, camera/microphone/GPS access, analytics/advertising SDK, automatic form upload, or direct login with a benefits agency is implemented in the reviewed source. Android preview manifest requests no runtime permissions and opens the configured HTTPS URL in the user's browser via an intent; the Play release architecture must be checked separately. Inspect actual build and hosted integrations for provider-side collection beyond the app source. The declarations below intentionally assume the web service is part of the experience, even though the current Android preview is an external browser launcher.

## Draft answers for Google Play Data safety

In Play Console, declare the *final distributed app* and service, not just a launcher with no Android permission requests. Data sent to the backend is collected even if the backend and account service are separate. Data processed by a genuine processor on our instructions may qualify for the service-provider exception to “sharing”; verify the agreements and any additional processors before selecting no sharing. Ordinary encryption in transit is not end-to-end encryption. This is a conservative worksheet, not a completed form.

| Play data category | Proposed collection and purpose for current design | Optional / required | Release verification |
|---|---|---|---|
| Personal info — Email address | Yes; account management and authentication. | Required for current email sign-in; confirm other providers. | Auth/SMTP templates and identity scopes. |
| Personal info — User IDs | Yes; authenticated account UUID, ledger-linked identifiers. Account management, functionality, security. | Required for cloud ledger. | Review linked IDs and device identifiers if added. |
| Personal info — Name | Yes; optional display name/nickname and household member labels. | Optional; identifiers/default labels can be used. | Check provider name claims if OAuth enabled. |
| Personal info — Other info | Yes; voluntarily chosen state and household size, account acknowledgment/choices. | Optional for basic ledger; comparison needs configuration. | Classify consent metadata precisely in final form. |
| Financial info — Other financial info | Yes; salaries, business income, cost and mileage estimates, totals. App functionality. | Optional by user entry. | Include all report data, source labels and user-entered amounts. |
| Financial info — Purchase history | Yes; expense records may represent purchases and other transactions. App functionality. | Optional. | No payment card data required. |
| App activity — Other user-generated content | Yes; free-form descriptions, source labels and expectations. App functionality. | Optional. | Tell users not to submit health information, IDs, account numbers or passwords in free-text fields. |
| App activity — Other actions / interactions | Review; requests for deletion, account/acknowledgment events, transaction operations and provider request logs. Functionality, account management, security. | Some actions optional; system logging may be required. | Check actual default platform collection and telemetry. |
| App info/performance — diagnostics, crash logs | Review host/provider request and error logging. Security/diagnostics, app functionality. | Confirm actual collection/opt-out. | No in-app analytics SDK found; not proof absence of provider logging. |
| Device or other IDs / approximate location | Review technical metadata, IP use and hosted provider identifiers. Choosing a state manually does not use device geolocation, and IP-derived location must be disclosed if actually used. | Confirm actual provider behavior. | Review configured analytics, logs, privacy agreements and any tracking; avoid GPS permissions. |
| Health info | No medical records or health-condition fields in the intended design; voluntarily using an income comparison may still reveal a user's interest in coverage. | Review classification. | Health apps declaration separately required, and Medicaid navigation/references warrant exact category review. |
| Files and docs, emails, contacts, SMS, payment account numbers, media | Not requested or accessed in current client. PDF printing/external links stay user-controlled; app does not read mailbox, phone or uploaded proof. | N/A for current design. | Verify former document bucket, release build/provider scope. Email address and transactional email processing still disclosed above. |

- **Encryption in transit:** expected HTTPS to hosted API/Auth, certificate-verified PostgreSQL TLS at runtime; verify across actual app and all configured SDKs/providers before declaring yes. Do not claim E2E or guarantees.
- **Account deletion:** in-app Profile and external URL `https://<confirmed-release-host>/account-deletion`; only mark yes once publicly reachable and operator fulfillment tested with fictional accounts. Archiving, freezing an account or deleting individual entries is not full account deletion.
- **Partial data deletion:** users can correct/remove individual raw records; removing members archives records. Review whether “delete some data” applies given derived receipts/logs and provider storage.
- **Sensitive data sharing:** disclose Vercel, Supabase, Resend and enabled OAuth in privacy policy even if they qualify for an exception in the form. Avoid claiming no collection simply because browser handles the launcher.
- **Other declarations:** Complete financial features and health apps declarations even where no selected features apply. Income bookkeeping and Medicaid comparison are not lending, payments or medical treatment; review relevant form categories, including financial management and health insurance navigation, rather than guessing. Review target audience and content rating, government-services/affiliation representations, and app access instructions for reviewers. Never imply official Medicaid endorsement.

## Release gates

### Must confirm with the operator before public enrollment

1. **Operator and privacy contact.** Confirmed by the operator on 2026-12-28: Joseph Tolley (individual); support/privacy contact: gigglesmakesmagic@gmail.com. This contact address is reused temporarily with the operator’s permission; the LLC is not the operator. Verify inbox delivery and monitoring before release. Choose an account-deletion fallback process for users who have lost access; verify the request with minimal information, and never ask for passwords or OTPs. Document a responsible operator, processing timetable and how users will learn completion/error without disclosing financial data. Confirm jurisdiction, adult/target-user scope, applicable user rights and any provider/data-transfer needs; obtain legal review of the privacy policy, terms, benefits disclaimer, security incident handling and any legally required exceptions to deletion.
2. **Storage and provider configuration.** Inventory the old document bucket and all object ownership, including retired versions and Auth-owned objects. Do not delete existing live objects merely because the feature is retired. Parent release audit found no current objects in the private retired bucket; recheck before enabling deletion or launch. Supabase security advisor reported leaked-password checking disabled; evaluate available controls and budget rather than silently assuming protection. Confirm active Supabase Auth/email configuration (verified domain, SMTP code templates, rate limits, password minimum, OAuth scopes if enabled), Vercel environment and stable public host, optional analytics/drains and ordinary provider logs. Confirm which provider agreements describe service-provider processing; do not assume external terms replace this app's policy.
3. **Retention schedule.** Ledger records are retained while needed for the account. Adopt a specific maximum processing time for a pending request, policy for deletion safeguard digest/timestamp and security/audit data, retention of technical logs and transactional email, backups and exceptional legal hold. Supabase Free does not provide automatic daily database backups; create an explicit secure backup/restore/reconciliation plan, not unlimited exports. Supabase Auth may keep audit events in the database; account deletion need not automatically erase separate audit/log systems. Resend documents email/log retention and individual email deletion limitations; verify the actual plan and configuration instead of promising immediate permanent erasure of all provider copies. Verify whether logs carry source/expense names, query identifiers or personal fields; ensure no bearer token, code or password is in output and avoid logging sensitive request content. Limit access, document destruction schedule, and never resurrect erased accounts from stale backups.
4. **Test actual deletion end to end.** On separate staging with two fictional users and provider Auth/Storage, test sign-up, email receipt/reset, login, protected household reads/writes/exports, sign-out, typed deletion confirmation, duplicate submission, immediate account lock, forbidden reads and writes by other accounts, operator authorization, Storage object removal, Auth identity removal, verified ledger/account purge, stale token and replay rejection, failed/partial fulfillment recovery, and non-target account unchanged. Audit tables, provider logs, backups and optional Storage against the agreed schedule. Never implement public deletion using exposed service credentials. Do not call a request complete until associated data is actually deleted as documented; do not restore old data later.
5. **Finalize both pages and app links.** Replace all bracketed placeholders and remove the draft notice only when the above decisions and checks are complete. Publish a date/version of the privacy policy and separate clear terms; material changes must be reviewed against the actual consent/acknowledgment flow. Confirm the profile deletion request, sign-in or support fallback, and external pathway work without requiring APK installation or membership of the developer's Vercel team. Test signed-out HTTP 200, clickable navigation, responsiveness and no third-party tracking requests on the policy/guidance pages. Keep the protected owner preview private until explicitly approved.
6. **Submit and maintain.** Re-review Play Data safety, financial and health declarations against the exact release bundle and actual provider config, not this worksheet alone. Account deletion URL must be stable and functional at submission; privacy policy must be readable without login, not a PDF, non-editable by visitors and not geographically limited. Revisit when features/data providers change.

### Official references reviewed 2026-12-28

- [Google Play User Data policy — privacy policy and account deletion](https://support.google.com/googleplay/android-developer/answer/10144311)
- [Google Play account deletion requirements](https://support.google.com/googleplay/android-developer/answer/13327111)
- [Google Play Data safety form and definitions](https://support.google.com/googleplay/android-developer/answer/10787469)
- [Financial features declaration](https://support.google.com/googleplay/android-developer/answer/13849271)
- [Health apps declaration](https://support.google.com/googleplay/android-developer/answer/14738291)
- [FTC Protecting Personal Information — inventory, minimize, retention, disposal](https://www.ftc.gov/business-guidance/resources/protecting-personal-information-guide-business)
- [FTC Start with Security — access and data protection](https://www.ftc.gov/business-guidance/resources/start-security-guide-business)
- [Supabase password hashing and protection](https://supabase.com/docs/guides/auth/password-security)
- [Supabase Auth audit logs and optional database persistence](https://supabase.com/docs/guides/auth/audit-logs)
- [Supabase backup guidance](https://supabase.com/docs/guides/platform/backups)
- [Supabase Free plan backups](https://supabase.com/kb/faqs/platform/free-plan-backups)
- [Supabase privacy policy and processor distinction](https://supabase.com/privacy)
- [Resend data handling and retention](https://resend.com/security/gdpr)
- [Vercel runtime logs and plan-specific retention](https://vercel.com/docs/logs/runtime)

### Free-plan security decision

[Supabase's password-security guidance](https://supabase.com/docs/guides/auth/password-security) confirms that leaked-password protection is Pro and above. Do not silently upgrade the project's plan. Verify the hosted minimum password length (at least eight), rate and OTP expiry limits, and email confirmation settings, and recommend strong unique passwords/password managers. Consider TOTP MFA and stronger production controls based on the app's sensitivity. Protect all operator accounts with MFA. The local test used real standalone Auth and captured mail in a local sink. The hosted smoke check confirmed both verification and recovery delivery to two distinct test-user addresses in one controlled Gmail mailbox; independent mailbox delivery and hosted code consumption remain to be tested.

### Authentication rollout controls

Before inviting external users, verify the hosted Auth email-confirmation requirement, reset delivery to two independent inboxes, exact allowed redirect URLs, OTP length/expiry, password policy, email send/rate limits and account revocation. Use invite-only enrollment initially; before opening unlimited public signup, implement and test a compatible CAPTCHA/bot protection flow and budget-aware app/API abuse controls. Merely switching on hosted CAPTCHA without client support may break signup. See [Supabase production checklist](https://supabase.com/docs/guides/security/production-checklist), [rate limits](https://supabase.com/docs/guides/auth/rate-limits) and [CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha). Recovery uses a separate client in the UI, but a verified provider recovery JWT remains a sensitive session token. Do not claim the API cryptographically limits recovery tokens to password change.


### Hosted smoke check result (2026-12-28)

See [account-deletion operations](account-deletion-operations.md#hosted-auth-smoke-check-2026-12-28).
Hosted email confirmation is enabled, anonymous sign-in is disabled, and email OTPs
are configured for eight digits and a 3,600-second expiry. Hosted signup is
currently enabled at the Auth provider, while the app is still owner-gated;
before general enrollment, add and verify invite-only enrollment or equivalent
abuse protection at the Auth boundary. No global settings were changed.
The provider-side deletion and stale-token checks passed. The hosted integrated
account deletion workflow remains a release gate.

### Proposed retention and recovery operations (not yet adopted)

- Process verified account deletion requests promptly, with a proposed maximum
  of 30 days absent documented legal/security exceptions; keep the active
  account locked while the operator resolves problems. Confirm the operator has
  monitoring and a secure fallback identity-verification process before promising
  this timeframe in the public policy.
- Keep active ledger data only while the account is maintained; remove the
  associated data after verified deletion. Retain the minimal pseudonymous
  completion marker until the maximum token lifespan, in-flight request window,
  and all eligible backup restore windows have passed and reconciliation is
  verified. Longer retention needs an explicit justified reason.
- Published provider defaults: the [Supabase Free log window](https://supabase.com/docs/guides/observability/logs)
  is one day for ordinary API/database logs; the database audit-log table had
  zero entries in a read-only check on December 28, but verify whether persistence
  is disabled rather than infer that audit events are never captured.
  [Resend email/log retention](https://resend.com/security/gdpr/) is 30 days
  on Free, Pro and Scale; individual outgoing emails cannot be deleted by the
  application. [Vercel runtime log retention](https://vercel.com/docs/logs/runtime)
  depends on plan (one hour Hobby, one day Pro, three days Enterprise,
  with longer windows on relevant add-ons). Verify the actual settings, traces,
  drains and exceptions before making a public statement.
- [Supabase Free backups](https://supabase.com/kb/faqs/platform/free-plan-backups)
  are not automatic daily backups. Proposed procedure: restricted encrypted
  offsite backups with a seven-day rotating window and verified restoration to
  a separate isolated database; revoke restored sessions and reconcile deletion
  markers before allowing access. Store backups only in an operator-controlled
  restricted location, not in the repository or ordinary shared files. Do not
  enable the deletion feature or public enrollment until backup/restore
  reconciliation and deletion request handling are tested. This proposal does
  not imply that a backup exists or any retention cleanup has been enabled.
