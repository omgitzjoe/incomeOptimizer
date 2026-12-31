# Release regression suite

All fixtures are fictional. Use a disposable local PostgreSQL instance (CI uses
PostgreSQL 17); never point these commands at a hosted or personal ledger.
The runners create unique databases and drop them on completion.

## Run the tests

From the repository root, install Python dependencies and use a local test
server with a role permitted to create disposable databases:

```sh
python -m pip install -r requirements.txt
python -m unittest discover -v -s tests -p test_ledger_report.py
python tests/run_suite.py
python -m unittest discover -v -s tests -p test_medicaid_limits.py
```

From `frontend/`, install the pinned dependencies, compile both web and Android,
and build a synthetic auth fixture. The browser test runner expects Chromium
and Poppler's `pdftotext` command for PDF validation.

```sh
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

The runner launches loopback-only web and API servers, runs all eight browser
suites, and closes servers and drops its fixture database. The synthetic auth
fixture is not a working Supabase connection. Set `CHROME_BIN` only to use an
alternative local Chromium executable.

## Coverage map

| Risk | Tests |
| --- | --- |
| Incorrect gross/net, rounding, refunds, missing mileage, mixed-income households | Household/API regression tests; seeded 20-member Decimal oracle; independent cross-month averages and report reconciliation |
| Invalid input, bad dates, extreme amounts, corrupted or excessive payloads | Release-edge API cases; calendar test covering every day in a 400-year Gregorian cycle |
| Stale or partial writes | Failed-refresh and repeated-key browser checks, transaction rollback, simulated database outage, concurrent retry, real committed-but-lost response with retry identity, duplicate expense and mileage races |
| Authentication and account privacy | Malformed credentials, auth provider failures, preview consent, owner-only gate, separate fictional accounts, legacy membership isolation and private receipt access under the restricted database role |
| Inconsistent history or source totals | Group/week/date pagination, archived records, monthly printable totals and weekly sums |
| Benefits estimate boundaries | All 51 jurisdictions, 14 months, 12 representative sizes, cents below/at/above every available threshold; unavailable inputs remain unavailable |
| Reminder correctness | Weekly/biweekly/monthly and longer cadences, Sunday windows, late entries, skips, removal, capacity, canonical saved source validation and repeat requests |
| Mobile/desktop usability | Compiled browser checks at narrow and wide widths, tutorial, keyboard, calendar, editing, theme, focus and refresh |
| Deployment compatibility | TypeScript checks, web and Android exports, migration fixtures and permissions |

CI runs this suite on pull requests and main. The runner reports failures rather
than silently converting them to successes. These are finite tests, not proof
that all possible states or combinations are correct.

## Additional checks before an external beta

- Fix and reproduce any open release-blocking findings, then rerun the complete
  suite and require both CI jobs to pass.
- Test signup, email verification/reset and session expiry using two explicitly
  invited, independent test accounts on a staging deployment; never use actual
  family records.
- Test a signed APK on physical Android devices (upgrade, native launch,
  authentication, connection loss, reconnect and app resume).
- Test realistic simultaneous requests, interruption after an app restart and
  household data volumes; define acceptable response
  latency and recovery/backup expectations.
- Review state/reference effective dates and terms/privacy before wider release;
  automated threshold tests validate the shipped data's behavior, not its legal
  accuracy or complete eligibility criteria.

### Optional real Auth and browser isolation check

Unlike the fast CI fixtures, this suite starts a **fresh, disposable**, local PostgreSQL cluster, standalone Supabase Auth and a local SMTP capture service. It sends no real email and never uses the hosted project's credentials or data. It verifies independent signup codes, password login and recovery (including incorrect/reused codes), cross-account ledger isolation, protected-preview denial, deletion-request isolation, an actual local Auth admin hard-delete followed by scoped transactional ledger purge, and optionally real browser account switching. It does not verify hosted email delivery or store approval.

Prerequisites: Python environment with the app's `requirements.txt` and `aiosmtpd==1.4.6`, installed PostgreSQL server tools, and the extracted [Supabase Auth v2.200.0 release](https://github.com/supabase/auth/releases/tag/v2.200.0) (binary and adjacent migrations directory). Run as a regular non-root user on a development computer. The test creates and removes its own temporary PostgreSQL directory; do not supply a live database URL.

```sh
python tests/run_real_auth_suite.py --auth-bin /path/to/auth --postgres-bin /path/to/postgresql/bin
```

For browser coverage, build the fixture bundle and supply a local Chromium binary:

```sh
cd frontend
npm ci
EXPO_PUBLIC_SUPABASE_URL=https://fixture.supabase.co \
EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_fixture \
EXPO_PUBLIC_SUPABASE_EMAIL_CODE_LENGTH=6 \
EXPO_PUBLIC_EXISTING_ACCOUNTS_ONLY=0 npm run build:web -- --output-dir dist-real-auth
cd ..
python tests/run_real_auth_suite.py --auth-bin /path/to/auth \
  --postgres-bin /path/to/postgresql/bin --chrome-bin /path/to/chromium
```

The browser forwards only the two fictional test origins to local processes; all other network requests are blocked. A short-lived admin JWT is generated using the fixture's random local Auth secret only; no real admin key is loaded. Do not deploy this fixture bundle.


## Release configuration and encrypted backup rehearsal

`test_release_gate.py` runs in the cloud-style database fixture and checks
exact policy digests, draft refusal, invite-only Auth settings, disallowed
accounts, versioned acknowledgment and deletion before consent. It makes no
hosted network requests.

`python tests/run_backup_rehearsal.py` uses a disposable local PostgreSQL
server (matching pg_dump/pg_restore major), the age CLI and age-keygen.
It creates fictional ledger records, encrypts and restores a backup locally,
checks exact totals/policies, rejects tampering and overwrite/incorrect
source, and ensures an older backup cannot pass reconciliation after an
account was deleted. Never point this runner at a real database.
