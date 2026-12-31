# Invite-only release and recovery operations

**Preparation only.** The existing owner preview and its records are not a
public beta. Do not promote, remove Vercel protection, or open enrollment
until the operator approves the exact release configuration and completes
the remaining checks.

## Configure a separate release

1. Use a separate Vercel release project and stable HTTPS hostname, keeping
   the owner-preview project, immutable URL, and access protection unchanged.
   Confirm Vercel plan eligibility and deployment settings. Do not put
   private environment values into a public repository.
2. Start with a small invitation-only group. Supabase Auth must disable new
   user self-signups, require confirmed email, and disable anonymous sign-ins.
   Provision specifically approved testers via supported admin tools; never
   manually confirm an unverified real person's address. Test the invitation
   and recovery experience. The release validates the Auth settings at startup,
   and refuses every authenticated user outside the explicit server-side
   allowlist. The original owner ID is not implicitly included. An operator
   should not remove an invitee from the allowlist until their requested export
   or removal is handled, unless necessary for security; a revoked user can
   use the verified support contact.
3. Finalize the privacy policy, terms, deletion procedure, effective date and
   retention schedule, with review appropriate to use in the intended
   jurisdictions. Version 1.0 of the static policies was approved by the
   operator on December 30, 2026. Future policy drafts deliberately block
   production startup. After review, remove any draft-only material and
   compute the exact combined digest:
   `python -c 'from pathlib import Path; from release_config import policy_digest; print(policy_digest(Path("static")))' `.
   Set this reviewed digest in the release environment. Any policy-file change
   invalidates the configured digest; users must acknowledge a new version.
   Prior owner-preview consent does not count. Access including account
   initialization is gated on current consent; requests for account deletion
   remain available to invited users even before accepting updated terms.
4. Set these server-only values on the separate release project:
   `INCOME_VERCEL_RELEASE=1`, `INCOME_RELEASE_MODE=invite-only`,
   `INCOME_RELEASE_HOST` (stable host only), `INCOME_RELEASE_ALLOWED_USERS`
   (comma-separated verified Auth UUIDs, maximum 30), and
   `INCOME_RELEASE_POLICY_DIGEST`. Require cloud mode, verified TLS, the
   restricted database role, `INCOME_ACCOUNT_DELETION=1`, and existing
   database/Auth configurations. Do **not** set `INCOME_VERCEL_PREVIEW=1`
   on the release project. The Expo build disables self-signup. None of
   these values should be copied into client code.
5. Verify signed-out privacy, terms and deletion pages at the exact stable URL.
   Verify that an uninvited Auth user cannot initialize or read a ledger,
   old consent is not accepted, valid consent is saved, two approved users
   cannot access one another's records, deletion is available, rate limiting
   is usable, and all test records are removed. Review Auth and email delivery
   quotas, and ensure endpoints do not disclose financial information in logs.
   The app invite list is not a replacement for Auth-side signup controls.
   Broad public registration is outside this release mode and needs bot
   protection, rate limits and cost controls before implementation.

## Backup and restoration (proposal for operator adoption)

Supabase Free does not provide scheduled daily backups. Keep the app's
ledger schema backed up separately from provider-managed Auth credentials;
an app ledger backup is not a complete Auth-service recovery. Choose an
operator-controlled storage location, protect the age private identity separately
from the encrypted backups, and use a verified encryption-recipient public
key. Never put a database password, private key, backup, current identity
list or deletion markers in GitHub, a public drive or a general chat.

Proposed cadence: one encrypted backup per day, rotate seven daily copies,
and verify a restoration regularly. Do not claim automatic backups are
configured until a scheduler and secure storage are actually established.
Use TLS with certificate verification for the real source and record the
exact host/database before the operator runs `scripts/backup-ledger.sh`.
The script refuses mismatched host/database confirmation and existing output
names, streams PostgreSQL custom-format data directly to [age](https://github.com/FiloSottile/age) (no plaintext
dump file), and writes an encrypted file. It does not delete or upload
backups. Test the decryption key before relying on it.

An illustrative operator invocation (substitute verified values):
```sh
export PGHOST=verified-postgres-host
export PGDATABASE=postgres
export PGUSER=verified-operator
export PGSSLMODE=verify-full
export PGSSLROOTCERT=/secure/provider-ca.pem
# Credentials must be supplied through an approved local credential mechanism.
scripts/backup-ledger.sh "$PGHOST/$PGDATABASE" AGE_PUBLIC_RECIPIENT /secure/offline/ledger-date.pgdump.age
```

Restore only to an isolated local database with the explicit
`income_restore_*_test` name and required non-login roles. The rehearsal
script refuses a remote host or existing ledger schema. Never run
`pg_restore` on production, expose the restored database to the public, or
restore old Auth credentials/sessions.

Reconcile restored data **before** considering activation. Capture the
current live verified identity IDs, pending deletion IDs and SHA-256
tombstone digests through an authorized operator from the current Auth and
database (not from the backup). Keep the snapshot encrypted/restricted and
use only a fresh complete verified list. For the offline read-only gate, the
snapshot JSON fields are `captured_at` (UTC ISO timestamp),
`active_user_ids`, `pending_user_ids`, `tombstone_hashes` (lowercase hex).
`python scripts/check-restored-ledger.py current-snapshot.json` refuses any
stale or blocked account reference or missing current deletion marker/request
and does not mutate data. If it blocks, keep the restoration isolated; the
operator must reconcile verified stale data, requests and deletion markers
before repeating the check. A successful gate is necessary but not sufficient:
verify row security and grants, totals, actual Auth identity mapping, schema,
provider state and recovery authorization before any controlled promotion.

Keep minimal deletion markers until maximum token lifetime, in-flight
operations and retained backup windows have expired and reconciliation is
verified; do not set an automatic TTL blindly. Proposed request processing
time is within 30 days after identity verification, subject to documented
legal or security exceptions. Monitor gigglesmakesmagic@gmail.com and
confirm a fallback identity verification procedure; never request passwords
or one-time codes. The operator must approve the actual procedure and backup
storage before publishing policy promises.

## Prior 0.19 hosted checks

PR #38 passed CI; the additive deletion migration added two restricted tables
and thirteen restrictive policies. The authorized disposable hosted identity
was created, given a fictional ledger and queued for removal under explicit
operator scope. The fulfillment function refused removal while Auth identity
existed, then passed after the identity was hard-deleted through the supported
dashboard. Replaying fulfillment was safe. Auth rejected the old access token,
refresh token and password. All thirteen pre-existing ledger table counts and
fingerprints were identical before migration and after QA cleanup (354 income,
expense and mileage rows). Only the pseudonymous QA deletion marker remains.
This did not establish the protected hosted UI route end to end: the protected
QA build could not be entered through the available access path. The prior
isolated real-Auth browser test verifies that UI locally. Do not misstate this
as a complete hosted browser test.


## Cloud setup reference (empty project only)

Use a dedicated Supabase project with MFA on its owner account. The app has ordinary user sessions and no app-wide administrator role.

1. For a new, empty project only, apply `db/schema.sql` as the database owner. Create a dedicated `income_cloud` login with a unique generated password, no privileged role memberships and no ownership of application objects. Then apply the ordered cloud migrations listed in `tests/fixture_schema.py` (excluding the initial schema already applied), as the database owner. The public runtime additionally uses `db/public_runtime.sql` under the separately approved release configuration. Skip the demo seed. Keep `income_optimizer` out of Supabase's exposed Data API schemas.
2. Enable email confirmation, configure production SMTP, and put `{{ .Token }}` in both the **Confirm signup** and **Reset password** templates so account confirmation and password recovery use codes. Routine sign-in uses email/password. Set the email OTP lifetime to 600 seconds and configure Auth rate limits. Match the project’s Email OTP length with `EXPO_PUBLIC_SUPABASE_EMAIL_CODE_LENGTH` at build time (default: 6; for the UrbanHustler project use 8). Disable anonymous Auth. The app verifies sessions against Supabase Auth and creates the user's private household on first sign-in. Independent linked-account invites are not implemented.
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


### Protected Vercel owner preview

Use the separate owner-preview project with Deployment Protection / Vercel
Authentication on its immutable preview URL. Scope cloud settings and
`INCOME_PREVIEW_OWNER_ID` to Preview; set `INCOME_VERCEL_PREVIEW=1`.
Vercel provides `VERCEL_URL`; provide the database CA as
`INCOME_DATABASE_CA_PEM` rather than a local CA file. The preview uses
the restricted, certificate-verified session-pooler connection. Production
access belongs to the separately configured public release, not this project.
Verify signed-out hosting denial before connecting fictional test data, then
verify API owner authorization as described above.

To enable the versioned preview notice on an existing preview, first ensure
`db/preview_consent.sql`, `db/benefits_household_state.sql` and
`db/benefits_review_dismissals.sql` are applied, then enable
`INCOME_PREVIEW_CONSENT=1` only for that preview. Never replay completed
migrations against a live database. Account deletion is separate.

Optional browser OAuth requires Google and/or GitHub configured in Supabase,
the exact approved HTTPS app origin (including the trailing slash) in the
redirect allowlist, and `EXPO_PUBLIC_AUTH_PROVIDERS=google,github` at build
time. Provider secrets stay in Supabase; the owner-preview app still restricts
the original account. Native uses email/password. Public release Auth settings
remain subject to the stricter configured gate.

### Historical migrations and scheduled review

Retain migration scripts for older database installations. The
`db/gig_payment_breakdown.sql` upgrade is historical and must not be rerun on
a fresh database initialized from the current schema. Schedule the Sunday
review separately using `db/schedule_sunday_reminder_check.sql` only after
verifying the preceding recurrence migrations and approved database job.
The established owner preview checks at 9 a.m. Mountain Sunday and stores an
aggregate; the database does not send direct push notifications. Dismissal of
an expected entry pauses that occurrence without altering financial records.
