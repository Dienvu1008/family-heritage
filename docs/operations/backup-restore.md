# Backup and recovery

## Objectives (initial, for a family/clan service)
- RPO ≤ 24 h with daily dumps; ≤ 5 min with WAL archiving / managed point-in-time recovery (recommended for medium/large deployments).
- RTO ≤ 2 h for a full restore. Measured restore of a small database: 0.7 s in CI (restore time grows roughly linearly with size; a 1 GB database restores in minutes).

## What to back up
1. PostgreSQL database (all state including audit trail).
2. Upload storage (`UPLOAD_DIR` or bucket). Blobs are content-addressed by random keys and never modified, so incremental copies (rsync, bucket versioning) are sufficient.
Both must be taken at about the same time; take the database dump first (a blob without metadata is harmless; metadata without a blob shows as a missing file).

## Procedure
```
# daily, encrypted, kept 30 days + monthly kept 12 months
pg_dump -Fc "$DATABASE_URL" | age -r <recipient-public-key> > fh-$(date +%F).dump.age
rsync -a --delete /data/uploads/ backup:/fh/uploads/
```
Backups contain personal data: encrypt them (age, GPG, or the platform's encrypted storage), restrict access, and store a copy off-site.

## Restore
```
createdb fh_restore
age -d -i key.txt fh-YYYY-MM-DD.dump.age | pg_restore -d fh_restore --no-owner --exit-on-error
# point DATABASE_URL at fh_restore, restore uploads, start the app, check /healthz and log in
```

## Verification (automated)
`scripts/backup-drill.ts` runs in CI on every push: seeds data through the API, dumps with `pg_dump -Fc`, restores into a fresh database, compares an md5 fingerprint of every table, checks that the append-only audit trigger still blocks updates, that no migrations are pending, and that login and an official fact work on the restored copy. Run it against staging before each release: `DRILL_SOURCE_URL=... DRILL_ADMIN_URL=... npm run backup-drill`.

## Data retention
See docs/security/privacy-model.md. Soft-deleted media remains in storage until an operator purge (planned job).
