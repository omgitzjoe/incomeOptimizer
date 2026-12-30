# Public launch handoff (not approval to enroll)

The stable launch address is [income-optimizer-app.vercel.app](https://income-optimizer-app.vercel.app). Its initial production deployment is a standalone static coming-soon page: no account forms, scripts, financial data, runtime variables or API. It does not link to the protected owner preview. The deployment source is in `public-launch/`; deploy only these two source files to the separate release project while enrollment is closed. The existing owner preview is not this project.

## Before replacing the static landing

- Confirm the operator will run this as an independent, noncommercial project while using the [Vercel Hobby plan](https://vercel.com/legal/terms). Keep the private owner preview protected. No paid features or plan upgrades are required for the landing.
- Verify the next unattended encrypted backup and configure seven-day rotation with explicit approval, preserve a secure separate recovery-key copy, and perform an isolated full restoration of a real encrypted dump with reconciliation. The manual scheduler trigger passed; that is not evidence that unattended scheduling and recovery are complete. The dump contains the ledger schema only, not Auth-service credentials.
- Confirm support inbox monitoring, a verified identity process for deletion requests, retention practices and review of the three draft pages. Include the exact effective date and permitted jurisdictions. Review the terms with qualified counsel; do not promise immunity from liability. Update native-device statements when the native Android implementation is released.
- Confirm federal mileage reference periods and current Medicaid reference handling before beta. The [IRS published the 2027 business rate of 76.5 cents](https://www.irs.gov/newsroom/irs-sets-an-increase-in-the-business-standard-mileage-rate-to-76-point-5-cents-per-mile-for-2027). Preserve historic rates; never backfill or overwrite individual mileage records with a new default. Avoid asserting unverified 2027 state eligibility amounts.
- Approve a small list of specific testers. Provision only approved addresses through supported Auth administration with verified email. Disable public self-signup, keep anonymous disabled, validate effects on the existing owner login/reset, and test deliverability. No broad enrollment until bot/rate controls and cost/usage monitoring have been verified.
- Complete `docs/release-operations.md` steps 3–5: finalize the reviewed policy files before hashing, set the reviewed digest and exact stable host plus allowlisted UUIDs server-side, configure the limited DB role and TLS and safe publishable Auth settings. Leave owner-preview variables off the separate release deployment. Build only from a reviewed source revision. Publish policy/deletion routes without Vercel login, but require Auth for ledger access.
- Verify independently from signed-out browser and two disposable invited accounts with only fictional data: successful invite and password recovery, old consent rejected, new consent required, non-invite login and cross-account access denied, full deletion workflow and revoked tokens, correct no-data signed-out responses. Complete tests before introducing real external tester records. Keep prior static landing as rollback; rollback must not open private owner access.

## Proposed wording for retention review — not yet policy

"Active account and ledger records are retained while your account is open or until you remove them or request account deletion. After a verified deletion request we restrict account access; an authorized operator aims to complete deletion within 30 days, subject to applicable legal or security obligations. A limited pseudonymous account-identifier digest and completion timestamp are kept for as long as needed to prevent stale sessions or backup restoration from recreating deleted accounts. We maintain encrypted ledger backups in restricted storage for disaster recovery; they are retained only for the documented recovery window and are not used to reinstate deleted accounts. Before recovery, we reconcile restored data with current account identities and deletion safeguards, and verify isolation before service resumes. Hosting, authentication and email delivery providers retain limited operational records under their own documented practices; their confirmed periods and any applicable legal exceptions will be stated here before enrollment. Supporting documents and reports you export remain under your own control."

Operator review must replace the non-specific backup-window/provider-period language with the verified policy. Do not promise seven-day deletion of all copies until both local and Google Drive rotation (including trash/retention behavior) are established. Keep pending requests and anti-resurrection markers long enough for maximum token life, in-flight operations, every retained copy and reconciliation. Separately confirm support correspondence retention and any obligations in launch jurisdictions.

## Public self-registration mode

The separate release supports `INCOME_RELEASE_MODE=public`. This is **not**
anonymous financial-data access: a verified email account and the exact current
policy agreement are required before any ledger initialization. The release
does not need a tester roster. Use the roadmap above for reviewed policies,
recovery, support, testing and the isolated release project. Do not turn on the
owner-preview release flag or change its protection.

For initial noncommercial Hobby/Free public enrollment, the operator must
inspect and verify the hosted Auth dashboard **before** deployment:

- Email/password enabled, confirm email enabled, public email signup enabled,
  anonymous and other sign-in providers disabled; strong password policy;
  existing eight-digit codes and at least one-minute resend cooldown preserved.
- Set total Auth-email rate cap to **3 per hour** as a conservative initial
  shared limit, not a maximum of three accounts or active users. This covers
  signup, reset and resend together; users may have to wait during bursts.
  Resend Free also caps email at 100/day and 3,000/month, shared with other
  sending activity on that account. At 3/hour the ledger can consume at most
  roughly 72/day or 2,232/month if the provider enforces the combined cap;
  confirm the dashboard semantics and actual limits. Monitor broader sending
  volumes, Auth/database usage and Vercel usage before opening enrollment.
- Preserve provider IP-based Auth rate limits; verify rejected abuse responses.
  Configure Cloudflare Turnstile in managed mode and provider and Vercel request
  abuse controls on the release project; do not rely on the client timer or
  in-memory counters for distributed limits. Rate caps still matter because
  bot protection cannot guarantee availability or eliminate all abuse.
- Set server-only `INCOME_PUBLIC_AUTH_PROTECTION=turnstile`,
  `INCOME_PUBLIC_EMAIL_HOURLY_LIMIT=3` and `INCOME_PUBLIC_AUTH_REVIEWED=1`
  only after separately verifying the above. The public Auth settings endpoint
  does not expose all rate/CAPTCHA controls; those environment flags are an
  operator attestation, not a replacement for actual provider settings.
  Do not set `INCOME_RELEASE_ALLOWED_USERS`. Keep required policy digest,
  deletion flag, restricted TLS/DB settings and exact stable host. Match the
  publishable Auth project URL and key between API and browser.
- Create a free managed Turnstile widget for the exact production host
  (no pre-clearance) and configure its public site key
  `EXPO_PUBLIC_TURNSTILE_SITE_KEY`. Configure the **secret** only at Supabase;
  validate its enforcement on direct Auth endpoints. The policy review draft
  discloses Cloudflare's role. Stage and verify updated owner web sign-in or
  an alternative protected access path first. Enabling Supabase CAPTCHA is
  global: legacy APKs or web versions lacking the widget cannot log in.
  The current native implementation directs a CAPTCHA-key-enabled build to
  the website; do not ship native authentication until a supported native
  challenge is implemented and tested. Web provides sign-in, signup, reset and
  signup resend with a fresh token. No hosted CAPTCHA setting changes merely
  by merging this code.
- Test incorrect/expired codes, rate-limit errors, unverified/revoked tokens,
  simultaneous independent account sessions, consent, cross-account reads and
  writes, deletion and reset in the actual hosted release after staging with
  disposable fictional accounts. A review attestation is not a hosted test.
- Rollback: promote the known static landing deployment on the release project
  (or clear its release flag) and verify no ledger API is public. Keep the
  owner project and its protected existing accounts unchanged; if abuse persists,
  disable Supabase self-registration to stop new identities without removing
  existing users. Corrections to reference calculations must preserve historical
  records; verify the 2027 rate and Medicaid caveats before publication.

Policy drafts remain deliberately non-effective until separately confirmed.


### Separate public database credential

Use the reviewed additive `db/public_runtime.sql` migration to create
`income_public` as NOLOGIN/NOINHERIT with exactly one membership: `income_cloud`
can be selected transaction-locally (SET TRUE), but is not inherited and cannot
be administered. No rows, policies or existing login credentials are changed.
After operator authorization, set a unique password and LOGIN securely and
verify its membership and absence of direct ledger or Auth privileges.
Use the new role's session pooler connection string in the release project's
sensitive server-only `INCOME_DATABASE_URL`; do not copy or reset the old
owner credential. The API validates the separate login and role attributes,
then performs `SET LOCAL ROLE income_cloud` before invoking the established
RLS policies and integrity triggers. Do not grant ambient inheritance instead:
existing source and mileage triggers rely on the exact current SQL role name.
The new role intentionally has the same effective ledger rights after switching,
not administrative rights. Role rotation or NOLOGIN is independent of the
owner preview. Test real TLS/session-pooler behavior in the hosted release before
promotion. The public API verifies all 15 ledger tables have active RLS; schema
additions require review of this check and backup-reader coverage.


### TLS readiness

The API still connects with libpq `sslmode=verify-full`, the project's trusted
CA and `gssencmode=disable`. A successful readiness check additionally requires
libpq's actual `PGconn.ssl_in_use` flag and PostgreSQL's backend SSL status
before selecting the ledger role. A session pooler introduces two connection
segments; `pg_stat_ssl` alone does not attest to the client-to-pooler segment
and may not be visible after switching the SQL role. Verify both conditions
before transaction-local role switching, then verify the full ledger-role/RLS
guard. Missing or false TLS status fails closed (503), never retries with weaker
certificate verification. See [libpq SSL verification](https://www.postgresql.org/docs/17/libpq-ssl.html)
and the [Supabase session-pooler connection guidance](https://supabase.com/docs/guides/database/psql).
