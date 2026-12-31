# Regression tests

All tests use fictional data and a disposable PostgreSQL 17 local server. Never point fixtures at the hosted database. GitHub Actions runs the mandatory checks on PRs/main.

## Run locally

```sh
python -m pip install -r requirements.txt
python -m unittest discover -v -s tests -p test_ledger_report.py
python -m unittest discover -v -s tests -p test_deploy_manifest.py
python -m unittest discover -v -s tests -p test_medicaid_limits.py
python tests/run_suite.py
cd frontend
npm ci
npm run typecheck
node --test ../tests/*.test.mjs ../tests/android_release_config.test.cjs
npm run build:web
npm run build:android
npx playwright install --with-deps chromium
EXPO_PUBLIC_SUPABASE_URL=https://keyboard-fixture.supabase.co \
EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_keyboard_fixture \
EXPO_PUBLIC_SUPABASE_EMAIL_CODE_LENGTH=6 \
EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY=0 \
npm run build:web -- --output-dir dist-auth-test
python ../tests/run_browser_suite.py
```

Browser tests need Poppler `pdftotext` and Chromium (optional `CHROME_BIN`). The runner creates/drops a disposable database and loopback servers. Tests cover household isolation, RLS, auth/consent/deletion, date and decimal boundaries, duplicate and replay/rollback races, record/source grouping and refresh, mileage/Medicaid calculations, reminders, printing, tutorial and security gates. CI also verifies actual TLS, encrypted recovery and native packaging; see workflow definitions.

## Additional isolated tests

- `python tests/run_backup_rehearsal.py`: disposable local PostgreSQL, matching pg_dump/pg_restore and age CLI/keygen. Tests encryption, tamper rejection, exact restoration and deleted-account reconciliation.
- Optional real standalone Supabase Auth with local SMTP sink: PostgreSQL server tools, `aiosmtpd==1.4.6` and [Supabase Auth v2.200.0](https://github.com/supabase/auth/releases/tag/v2.200.0) binary + migrations. Run as non-root:

  ```sh
  python tests/run_real_auth_suite.py --auth-bin /path/to/auth --postgres-bin /path/to/postgresql/bin
  ```

  Optional Chromium requires the `dist-real-auth` synthetic build: set `EXPO_PUBLIC_SUPABASE_URL=https://fixture.supabase.co`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_fixture`, `EXPO_PUBLIC_SUPABASE_EMAIL_CODE_LENGTH=6`, `EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY=0`, then `npm run build:web -- --output-dir dist-real-auth` in frontend. Add `--chrome-bin /path/to/chromium` to the runner.

Use [release operations](../docs/release-operations.md) for hosted and actual-device checks. Passing fixtures cannot prove every possible case or provider delivery, eligibility, or Play install.
