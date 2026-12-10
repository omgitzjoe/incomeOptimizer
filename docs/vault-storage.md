# Verification vault storage budget

Keep originals in storage the user controls. The vault is for active paperwork,
not backups. A user can download an item before deleting it. There is no
automatic deletion. At launch, budget 20 files of at most 3 MiB (60 MiB
maximum) per account. At full use, 1,000 accounts would require about 59 GiB of
stored file bodies, before any provider overhead, transfers or backups.

The current owner-only preview accepts generated sample files only. The latest
Flask API checks the budget before writing and serializes upload attempts
across workers using a PostgreSQL transaction lock. The browser shows capacity;
deleting a file makes room. This is not a project-wide Supabase storage cap.
Older pinned previews and direct Storage operations do not use the Flask check.

Before public rollout, have one authoritative upload path: remove client
write access to the bucket and atomically reserve count and bytes in a
per-account quota ledger before initiating storage. Reconcile ambiguous
upload outcomes before releasing reservations. Test against direct Storage,
parallel writes, and retries; set a project storage/egress budget and alerts.
Do not enable personal documents in the meantime.
