# Release and recovery operations

Public app: https://income-optimizer-app.vercel.app/. Keep the independently protected owner preview unchanged. Use the approved free/noncommercial setup; do not silently enable paid services or change providers.

## Release checklist

1. Review exact PR, migrations and policy changes; require passing PostgreSQL/API, browser, TypeScript, web/Android and relevant native QA checks. Never replay a fresh schema or applied migration on production. Verify references and preserve historical amounts.
2. Deploy exact tested main using `deploy-files.txt` to the existing Vercel release project. Preserve configuration and previous verified deployment for rollback. Check `/readyz` (200, ready true), `/healthz` (204), signed-out ledger (401), policy/deletion pages and native challenge (200), then fictional authenticated signup, reset, consent, isolation and records.
3. For native changes increment name/code, dispatch **Android native bundle** from exact main with only public Supabase and Turnstile client keys. Verify unsigned AAB/APK manifest, package/version, SHA-256 and 16 KB library alignment; artifact is not Play publication.
4. On the owner's PC, sign using their existing backed-up upload key; never transmit or regenerate the key for a routine update:

   ```powershell
   git pull --ff-only origin main
   powershell -NoProfile -File .\scripts\sign-android-release.ps1 -BundleZip "$env:USERPROFILE\Downloads\Income-Optimizer-<version>-Unsigned-Android.zip" -ZipSha256 "<verified SHA256>" -ExpectedVersionCode <code>
   ```

   Script prompts locally for password and verifies under `Downloads\IncomeOptimizer-<version>`. Self-signed certificate warnings are expected, failure/mismatch is not. Upload signed **AAB** to the intended Play testing track; APK is for direct testing. Package `com.incomeoptimizer.app`. Play-signed installations may conflict with sideloaded APK signer; verify cloud records before any uninstall.
5. Verify real Android login, security check, signup/reset, terms, record edits/refresh, monthly history/printing, theme, offline/reconnect, account isolation/deletion request and correct version. Play production requires separate approval/testing. Check [current Play testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465), app access, policy and deletion links, Data safety, government/health/financial declarations, content rating, age audience and actual screenshots. Use isolated reviewer credentials, not the owner's ledger. No ads or purchases; independent planning tool, not government-affiliated. Web users do not count as Android testers.

## Cloud configuration

For a fresh **empty** project, apply `db/schema.sql` and ordered migrations in `tests/fixture_schema.py` as owner, then reviewed public runtime migration. Do not seed real environments. Keep ledger schema out of the exposed Data API. Separate `income_public` login must only SET LOCAL ROLE to `income_cloud` (no inheritance/admin privileges); restricted ledger RLS stays active. Keep owner login separate.

**Server:** `INCOME_EXPO_CLOUD=1`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `INCOME_DATABASE_URL`, `INCOME_DATABASE_CA_PEM` (local CA file via `INCOME_DATABASE_CA`), `INCOME_VERCEL_RELEASE=1`, `INCOME_RELEASE_MODE=public`, `INCOME_RELEASE_HOST`, `INCOME_ACCOUNT_DELETION=1`, `INCOME_RELEASE_POLICY_DIGEST`. Use secret storage; verify both client and backend TLS, `sslmode=verify-full`, `gssencmode=disable`. Fail closed; don't downgrade TLS or RLS.
 
**Auth:** Require verified email, password, eight-digit codes, 600s OTP lifetime, 60s resend and anonymous disabled. SMTP templates for signup/reset use `{{ .Token }}`. Preserve approved managed Turnstile and server/IP rate limits, initial shared Auth email cap 3/hour. Monitor free-plan quotas and actual abuse responses. Configure Turnstile secret **only** in Supabase. Set `INCOME_PUBLIC_AUTH_PROTECTION=turnstile`, `INCOME_PUBLIC_EMAIL_HOURLY_LIMIT=3`, `INCOME_PUBLIC_AUTH_REVIEWED=1` only after verifying provider settings. Public mode has no allowed-user roster.

**Client:** `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `EXPO_PUBLIC_SUPABASE_EMAIL_CODE_LENGTH=8`, `EXPO_PUBLIC_TURNSTILE_SITE_KEY`, `EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY=0`; native `EXPO_PUBLIC_API_URL=https://income-optimizer-app.vercel.app` and approved release host. Only publishable keys go in client. Do not disable CAPTCHA to support a legacy build.

**Policy:** Approved actual policy files are `static/privacy.html`, `static/terms.html`, `static/account-deletion.html`. Keep current reviewed bytes; changes require review and updated consent digest:

```sh
python -c 'from pathlib import Path; from release_config import policy_digest; print(policy_digest(Path("static")))'
```

Verify claims and retention against actual services: Supabase Auth/Postgres, Vercel, Resend, Cloudflare. Avoid storing documents, unnecessary logs or private data in Git. Support monitored at gigglesmakesmagic@gmail.com. Follow [account deletion](account-deletion-operations.md) for verified requests.

Owner preview: `INCOME_VERCEL_PREVIEW=1`, `INCOME_PREVIEW_OWNER_ID`, `EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY=1` and protected immutable Vercel host. Do not share public release credentials or set both flags. Preview consent separately configured and migrated; optional browser OAuth only with provider configuration and exact allowed redirect. Invite-only mode uses server-side allowed verified UUIDs, disables public signup.

If deployment fails, restore previous verified stable alias; never relax Auth, TLS or RLS. If abuse persists, disable new signup while preserving existing accounts.

## Backup and recovery

Daily 8 a.m. encrypted ledger backup is configured on the owner's Windows PC to private Drive. Confirm successful runs and keep the age recovery key separately/offline. No automatic expiry is approved. A ledger dump is not an Auth-service backup. Never commit dumps, keys, database passwords, identity snapshots or signing credentials.

For a manually verified operator source, use a matching PostgreSQL client, certificate-verified TLS and secure local credential mechanism:

```sh
export PGHOST=verified-host PGDATABASE=postgres PGUSER=verified-operator
export PGSSLMODE=verify-full PGSSLROOTCERT=/secure/provider-ca.pem
scripts/backup-ledger.sh "$PGHOST/$PGDATABASE" AGE_PUBLIC_RECIPIENT /secure/ledger-date.pgdump.age
```

The script streams directly to age, refuses mismatched source or overwrite and does not delete backups. Restore only into an isolated local `income_restore_*_test` database with matching PostgreSQL client and required non-login roles; set `PGHOST=127.0.0.1` and the disposable `PGDATABASE`, then run `scripts/rehearse-ledger-restore.sh encrypted.pgdump.age private-age-identity`. Never restore into production or expose the disposable database.

Before any recovery promotion, obtain a fresh (within 30 minutes), complete authorized current Auth/deletion snapshot (not from backup), encrypted and restricted. JSON fields: `captured_at` (UTC ISO), `active_user_ids`, `pending_user_ids`, `tombstone_hashes`. Run `python scripts/check-restored-ledger.py current-snapshot.json` against the isolated restored database. It rejects stale/blocked identities and missing deletion markers; do not promote failed reconciliation. Verify actual identities, RLS/grants, counts/totals and recovery authorization after passing. Keep deletion markers through every retained restore window.

Restore verification was completed December 30, 2026; periodically rehearse again. Never assume scheduler success without checking logs.
