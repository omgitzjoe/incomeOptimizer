#!/usr/bin/env bash
# Operator-run backup to an operator-controlled, encrypted destination.
# Uses PostgreSQL environment/service credentials; never put passwords in the command.
set -euo pipefail
umask 077
if [[ $# != 3 ]]; then
  echo 'Usage: backup-ledger.sh HOST/DATABASE AGE_PUBLIC_RECIPIENT /absolute/new-backup.pgdump.age' >&2
  exit 2
fi
: "${PGHOST:?Set the exact PostgreSQL host}"
: "${PGDATABASE:?Set PGDATABASE}"
[[ "$1" == "$PGHOST/$PGDATABASE" ]] || { echo 'Source confirmation mismatch' >&2; exit 2; }
[[ "$2" =~ ^age1(pq1)?[a-z0-9]+$ ]] || { echo 'Supply the verified age public recipient' >&2; exit 2; }
[[ "$3" == /*.pgdump.age && ! -e "$3" && ! -L "$3" ]] || { echo 'Choose a new absolute encrypted output name' >&2; exit 2; }
case "$PGHOST" in
  localhost|127.0.0.1|::1) ;;
  *) [[ "${PGSSLMODE:-}" == verify-full && -n "${PGSSLROOTCERT:-}" ]] || { echo 'Remote source requires TLS certificate verification' >&2; exit 2; };;
esac
# Refuse service-file/hostaddr overrides that could select an unconfirmed server.
[[ -z "${PGSERVICE:-}" && -z "${PGSERVICEFILE:-}" && -z "${PGHOSTADDR:-}" ]] || { echo 'Use explicit host/database; no service or host address overrides' >&2; exit 2; }
[[ "$PGHOST" != *,* && "$PGDATABASE" != *'='* && "$PGDATABASE" != *'://'* ]] || { echo 'Invalid database target' >&2; exit 2; }
command -v age >/dev/null || { echo 'Install age from a trusted distribution first' >&2; exit 2; }
tmp=$(mktemp "$(dirname "$3")/.ledger-backup.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
# The custom-format dump is streamed directly into encryption; no plain dump
# is written to disk. Full schema/ACL restored only into a disposable DB.
pg_dump --format=custom --schema=income_optimizer --no-owner --no-password |
  age --encrypt --recipient "$2" > "$tmp"
[[ -s "$tmp" ]] || { echo 'Backup produced no encrypted data' >&2; exit 1; }
# Hard link commits a new name atomically and cannot overwrite an existing backup.
ln -- "$tmp" "$3"
echo "Encrypted ledger backup saved. Verify restore before trusting it."
