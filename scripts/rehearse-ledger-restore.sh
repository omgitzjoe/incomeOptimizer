#!/usr/bin/env bash
# Restore only into a brand-new local disposable PostgreSQL database.
set -euo pipefail
umask 077
[[ $# == 2 && -f "$1" && -f "$2" ]] || { echo 'Usage: rehearse-ledger-restore.sh encrypted.pgdump.age private-age-identity' >&2; exit 2; }
case "${PGHOST:-}" in localhost|127.0.0.1|::1) ;; *) echo 'Restore requires a local server' >&2; exit 2;; esac
[[ "${PGDATABASE:-}" =~ ^income_restore_[a-zA-Z0-9_]+_test$ ]] || { echo 'Use a new disposable income_restore_*_test DB' >&2; exit 2; }
[[ -z "${PGHOSTADDR:-}" && -z "${PGSERVICE:-}" && -z "${PGSERVICEFILE:-}" ]] || { echo 'No connection overrides' >&2; exit 2; }
[[ "$(psql -X -v ON_ERROR_STOP=1 -Atc "SELECT to_regnamespace('income_optimizer') IS NULL")" == t ]] || { echo 'Restore target is not an empty ledger database' >&2; exit 2; }
# Never stream a decrypted dump straight into a live database. This script
# deliberately supports a local disposable target only.
age --decrypt --identity "$2" "$1" >/dev/null
age --decrypt --identity "$2" "$1" |
  pg_restore --dbname="$PGDATABASE" --single-transaction --exit-on-error --no-owner --no-password
echo 'Restored to an isolated local database. Do not serve it before account reconciliation.'
