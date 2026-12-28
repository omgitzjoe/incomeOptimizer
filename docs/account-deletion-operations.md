# Account deletion: controlled fulfillment

## User flow

The backend takes the identity only from the verified Supabase bearer token.
Never send a target user ID from a client. The exact phrase `DELETE MY ACCOUNT`
confirms a permanent deletion **request**, not a completed deletion.

The app should offer the privacy and account deletion pages and the request in
Profile; a signed-out user can sign in or use password recovery first. Export
or save needed records before confirming. The pending account immediately
loses access to personal data at both API and database levels. The request
remains visible after signing in until authentication identity removal. A
successful queued response is not evidence that the account is erased.

`GET /api/v1/account/deletion` returns an enabled flag, status, and UTC request
time. `POST` requires exactly `{"confirmation":"DELETE MY ACCOUNT"}`. The first
submission returns 202 (pending); exact retries return 200 with the original
timestamp. There is no public account lookup or erase-by-ID endpoint.

## Release and migration prerequisites

- Apply `db/account_deletion_requests.sql` after all cloud schema migrations.
  It creates two private tables, one lock function, restrictive RLS barriers
  and an operator-only fulfillment function. Applying it does not remove
  any existing users, records, provider identity, files or settings.
- Test on an entirely separate hosted staging project with fictional
  accounts before permitting public registrations. The local tests simulate
  Auth and Storage preconditions; they do not validate actual provider admin,
  email or object deletion.
- Set `INCOME_ACCOUNT_DELETION=1` on the specific approved server deployment.
  Never enable without the migration and an available operator. The app must
  not have any Supabase service-role key, admin key, or privileged SQL role.
- Keep the deletion migration active on rollback; once deletion requests have
  been accepted, maintain an owner-authenticated status surface and an
  operator process. An older release cannot bypass the restrictive policies,
  but would not display the new status UI.
- The database runtime must use READ COMMITTED, the existing default.
  Per-account advisory transaction locks prevent current and older runtime
  writes from racing pending/completed account deletion. The lock function
  fails closed for absent identities or other isolation modes.
- Before inviting testers, verify these routes against the actual protected
  staging deployment, including separate Auth identities, a real disposable
  Storage object if the retired bucket is present, and the operator's
  privileges. Verify the privacy notice, operator contact/access process,
  retention policy, backups, response cadence and registration rules.

## Operator procedure (not an app feature or automated job)

Use only the correct approved project and the exact UUID of an existing
authenticated deletion request. Do not run against an actual user's data
without their confirmed request. No manual deletion is authorized merely
by deploying the feature.

1. Review the private queue under an operator-only database connection.
   Verify the UUID and request timestamp with the matching **Auth > Users**
   identity. Never use a display name or email as the deletion key. If the
   request seems suspicious or ownership is uncertain, pause and verify the
   requester through an approved secure account-support channel. Do not
   delete an account whose identity/request does not match. Recheck the
   selected project before taking destructive action.

   ```sql
   SELECT user_id, requested_at
   FROM income_optimizer.account_deletion_requests
   ORDER BY requested_at;
   ```

2. If the retired private document bucket exists, inspect only that account's
   `benefits-verification-documents/<UUID>/` prefix and ownership. Delete only
   those actual objects using the Supabase Storage dashboard or authenticated
   [Storage removal API](https://supabase.com/docs/reference/javascript/storage-from-remove).
   Verify the prefix and owner metadata are empty. Do **not** delete Storage
   metadata through SQL (this does not remove object bytes); never delete a
   whole bucket or unrelated files. The old `income_benefits_private.document_owners`
   allowlist should cascade when the Auth identity is deleted. Escalate any
   unrelated bucket or unusual ownership/metadata instead of broadening the
   deletion.

3. Use the Auth admin dashboard or supported
   [Auth hard-delete API](https://supabase.com/docs/reference/javascript/auth-admin-deleteuser)
   to remove exactly that identity (not soft-delete). Never run SQL
   `DELETE FROM auth.users` on a hosted project. If any prerequisite fails,
   leave the request pending and retry only after reconciliation. Access to
   the ledger remains blocked by the pending row. Check the identity,
   linked provider identities and refresh sessions are absent; the database
   procedure independently refuses to purge while they remain.

4. Connect as the trusted migration-owner/operator (must have BYPASSRLS or
   be a database superuser); **not** the runtime `income_cloud` role. In a
   transaction, substitute the exact approved pending UUID. The placeholder
   below is deliberately invalid. Verify the function result before counting
   the request as fulfilled.

   ```sql
   BEGIN;
   SET LOCAL lock_timeout = '5s';
   SELECT income_optimizer.fulfill_account_deletion('<verified-request-uuid>'::uuid);
   COMMIT;
   ```

   The function validates a pending request, an absent Auth identity, and
   the retired Storage prerequisites; it cannot perform the Auth removal or
   delete Storage objects itself. It purges income, expense and mileage
   entries, household people (including archived people), reminders, saved
   sources, expense tags, Sunday-check state, operation receipts, consent
   acknowledgments, benefits profile and memberships associated with the
   account. It never deletes a different account's household solely because a
   membership row refers to it. Child relationships are removed atomically;
   a missing permission, new FK, unexpected provider schema or other error
   means **rollback**, not success. Check the queue row is gone and the
   expected pseudonymous completion marker now exists. A repeated invocation
   of the same request is safe.

5. Keep only a minimal security/audit marker: a SHA-256 digest of the deleted
   random account UUID and completion time, not the UUID, email, financial
   content or request payload. This pseudonymous marker prevents a request
   authenticated before identity deletion from recreating an account. No
   automatic expiration is asserted. The operator must establish and disclose
   a retention period that exceeds maximum Auth token lifetime, in-flight
   request duration, and any relevant restore window before removing markers.
   Do not restore a deleted account from a backup. Provider audit logs,
   email delivery metadata and automatic backups may follow provider-specific
   retention; do not promise their immediate erasure. Do not log tokens,
   private records, object paths or user identifiers in public issue trackers.

## Verification

Local automated tests cover authenticated typed requests, idempotency,
cross-origin rejection, pending access block, legacy RLS access after request,
concurrent operation ordering, operator privilege and prerequisites, atomic
account-scoped purge, other-account preservation, migration reapplication,
and stale authentication resurrection prevention. Tests use disposable
PostgreSQL fixture data and, in the real-auth browser suite, a standalone
Supabase Auth server with a local SMTP sink. No private production ledger
data was used for these tests.

### Hosted Auth smoke check (2026-12-28)

- Two newly created QA-only email aliases both received account verification
  and password recovery messages from the configured Income Optimizer sender
  within seconds. The aliases deliver to the same controlled mailbox; this is
  not an independent-mailbox or hosted one-time-code consumption test.
- Both unconfirmed accounts were denied password sign-in. A third disposable
  account was created with the supported Auth dashboard confirmation option,
  then logged in successfully. Its authenticated direct Data API request for
  the private ledger schema was denied.
- The confirmed QA account was hard-deleted through the Auth dashboard.
  Subsequent Auth user lookup with its former access token returned 403,
  using its former refresh token returned 400, and its original credentials
  returned 400 invalid credentials. The original account was not selected.
  The remaining two QA identities were also hard-deleted.
- Verified no QA users, identities or sessions remain; the original Auth
  user count returned to one. Before/after row counts and fingerprints of
  all thirteen application tables matched exactly (including 151 income,
  154 expense and 49 mileage records). No QA ledger rows or production
  migrations were written. No test credentials were retained.
- This verifies hosted mail delivery and the provider's account-removal
  prerequisite. The release candidate's complete deletion-request and
  financial-ledger purge process passed the isolated local real-auth suite,
  but has not yet run as a hosted integrated flow. The deployed app remains
  protected and the candidate's deletion migration is not live. Before
  enrollment, run the full flow on an isolated hosted test deployment,
  including code consumption and reset/password change with test users.
