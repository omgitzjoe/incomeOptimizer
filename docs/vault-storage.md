# Verification vault storage budget

Keep originals in storage the user controls. The vault is for active paperwork,
not backups. A user can download an item before deleting it. There is no
automatic deletion. The budget is 60 MiB total per account, whether used by one
large file or many small ones. At full use, 1,000 accounts would require about
59 GiB of stored file bodies, before provider overhead, transfers or backups.

The owner-only preview still accepts only a generated sample PDF. Its API
compares committed file sizes against the shared budget and uses a PostgreSQL
transaction lock to serialize vault writes across workers. Older pinned
previews and direct Storage operations are not covered by this preview check.

Before enabling personal documents, use a resumable upload directly to private
staging storage rather than sending file bodies through the preview's Flask
JSON endpoint. Verify that the project and bucket accept a full 60 MiB object.
Give the user a path-scoped upload authorization only after atomically reserving
the bytes in a per-account quota ledger. Verify stored size before committing
and reconcile ambiguous or uncompleted uploads before releasing reservations.
Prevent unreserved direct writes; exercise parallel uploads, recoveries, and
exact-limit cases with fictional files. Set project storage and transfer alerts.
