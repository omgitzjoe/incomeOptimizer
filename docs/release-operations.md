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
