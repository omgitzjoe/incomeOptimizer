# Account deletion runbook

The app accepts only an authenticated own-account request with `DELETE MY ACCOUNT`; pending access is blocked, retries return the original request. A request is not a completed deletion. Keep the deletion migration active on rollback. The runtime role may not fulfill deletion.

## Operator-only fulfillment

Use the correct approved project, verified pending UUID and trusted database owner with BYPASSRLS/superuser privileges, never `income_cloud`. Never use a display name/email as the deletion key or perform destructive actions just because the feature was deployed.

1. Inspect the private queue; match the UUID and timestamp to the Auth user. If uncertain, securely verify identity first.

   ```sql
   SELECT user_id, requested_at FROM income_optimizer.account_deletion_requests ORDER BY requested_at;
   ```

2. If the retired private bucket exists, verify that account's `benefits-verification-documents/<UUID>/` prefix and object ownership. Remove only matching objects via supported Storage admin UI/API and verify absence. Never delete Storage metadata by SQL or remove the entire bucket. Escalate unknown ownership.
3. Hard-delete exactly that Auth identity through the supported Auth admin UI/API (not SQL, not soft delete). Verify identity, linked identities and sessions are absent. Stop on failure; pending state continues to block access.
4. Execute and verify the scoped fulfillment result:

   ```sql
   BEGIN;
   SET LOCAL lock_timeout = '5s';
   SELECT income_optimizer.fulfill_account_deletion('<verified-request-uuid>'::uuid);
   COMMIT;
   ```

   The transaction fails closed if Auth/storage prerequisites aren't met. It purges only associated ledger, preferences, sources, receipts, reminders and memberships. Verify the queue row is gone, the completion hash exists and unrelated accounts remain untouched. A repeated fulfillment is safe; an error means rollback.
5. Retain the minimal SHA-256 UUID digest and completion time to prevent resurrection through stale requests or backups. Keep it across all retained backup/reconciliation windows. Never restore deleted accounts, promise immediate removal of provider logs, or put identifiers/records in public logs.

Support: gigglesmakesmagic@gmail.com. Target verified request completion within 30 days subject to documented exceptions. See the live [privacy](https://income-optimizer-app.vercel.app/privacy) and [deletion](https://income-optimizer-app.vercel.app/account-deletion) pages and [recovery operations](release-operations.md#backup-and-recovery).
