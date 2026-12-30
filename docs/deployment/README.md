# Deployment

## Requirements
- Node.js 22+ (24 recommended) or the container image.
- PostgreSQL 15+ (17 tested) with `gen_random_uuid()` (built in since 13).
- HTTPS reverse proxy (Caddy, nginx, a managed load balancer). Required for the Secure cookie.
- Media storage: a persistent volume (`STORAGE=local`) or an S3-compatible bucket (`STORAGE=s3`).
- An SMTP relay or mail API for the outbox worker (not bundled; see "Email").

## Configuration (environment variables)
| Variable | Required | Default | Meaning |
|---|---|---|---|
| NODE_ENV | prod | – | `production` enables logging and requires DATABASE_URL, PUBLIC_URL and FH_SECRET_KEY |
| DATABASE_URL | prod | – | PostgreSQL connection string. If unset (dev only) an embedded PGlite at PGLITE_DIR is used |
| PUBLIC_URL | prod | http://localhost:5173 | External URL used in invitation/reset links. Must be `https://` in production (Secure cookies) |
| FH_SECRET_KEY | prod | development key | 32 random bytes, base64 (`openssl rand -base64 32`). Encrypts MFA secrets (AES-256-GCM). **Losing it disables every account's MFA**; rotating it requires an MFA reset per user |
| PORT / HOST | | 3000 / 127.0.0.1 | Listen address (container sets HOST=0.0.0.0) |
| WEB_DIR | | – | Serve the built web client from this directory (hashed `/assets/` cached for a year, shell revalidated) |
| TRUST_PROXY | | – | `1` behind a reverse proxy so rate limits use the client IP |
| RATE_LIMIT_STORE | | database | `database`: limits shared by all instances (PostgreSQL UNLOGGED table). `memory`: per process, single instance only |
| STORAGE | | local | `local` (UPLOAD_DIR) or `s3` |
| UPLOAD_DIR | | ./uploads | Media directory for `STORAGE=local` |
| S3_BUCKET | s3 | – | Bucket name (versioning recommended, see backup-restore.md) |
| S3_REGION / S3_ENDPOINT | | us-east-1 / AWS | Endpoint for S3-compatible services (MinIO, Ceph, R2, Wasabi…) |
| S3_FORCE_PATH_STYLE | | provider default | `1` for most self-hosted S3 servers |
| S3_PREFIX | | – | Key prefix when the bucket is shared |
| S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY | | platform credentials | Omit to use an instance role or `AWS_*` variables |
| MAX_UPLOAD_MB | | 25 | Per-file upload limit |
| MAX_CLAN_STORAGE_MB | | 5120 | Default per-clan media quota (can be changed per clan in the database) |
| MEDIA_RETENTION_DAYS | | 30 | Removed media is kept this long before `purge-media` deletes the objects |
| DELETION_COOLING_DAYS | | 7 | Waiting period between an account-deletion request and its execution |
| PGLITE_DIR | | ./.pglite-data | Embedded database directory (development; `memory://` for throwaway runs) |
| SMTP_URL / MAIL_FROM | mail job | – | Mail delivery (see "Email") |
| OPERATOR_NAME | operator jobs | – | Recorded in the audit log by `mfa-reset` and `legal-hold` |

Numbers and option values are validated at start: a typo such as `MAX_UPLOAD_MB=25MB` stops the server
with a clear message. Check a configuration without starting the server or touching the schema:

```
node apps/api/dist/jobs.js check-config     # validates env, probes database + storage; prints no secrets
```

Secrets (DATABASE_URL, FH_SECRET_KEY, S3 and SMTP credentials) come from the platform's secret store; never commit `.env` files.

## Option A: container
```
docker build -t family-heritage .
docker run -d --name fh -p 3000:3000 \
  -e NODE_ENV=production -e DATABASE_URL=postgres://... -e PUBLIC_URL=https://giapha.example.vn -e TRUST_PROXY=1 \
  -v fh-uploads:/data/uploads family-heritage
```
Tagged releases publish `ghcr.io/dienvu1008/family-heritage:<tag>`.

## Option B: Node directly
```
npm ci && npm run build
NODE_ENV=production DATABASE_URL=... PUBLIC_URL=... WEB_DIR=apps/web/dist node apps/api/dist/main.js
```
Migrations run automatically at start (safe with several instances: advisory lock). To migrate separately: `node apps/api/dist/jobs.js migrate`.

## Reverse proxy (Caddy example)
```
giapha.example.vn {
  reverse_proxy 127.0.0.1:3000
  request_body { max_size 30MB }
}
```

## Scheduled jobs
All jobs are `node apps/api/dist/jobs.js <job>` with the same environment as the server.

| Job | Schedule | What it does |
|---|---|---|
| `mail` | every minute | Delivers queued emails (needs SMTP_URL, MAIL_FROM) |
| `reminders` | daily, e.g. 06:00 Asia/Ho_Chi_Minh | Queues memorial-day reminder emails |
| `deletions` | daily | Executes account deletions whose cooling-off period ended (`--dry-run` to preview) |
| `purge-media` | daily | Deletes stored objects of media removed more than MEDIA_RETENTION_DAYS ago |
| `verify-media` | weekly and after every restore | Checks every media object exists with its recorded SHA-256; exit 1 if not |
| `check-config` | on each deploy | Validates configuration, database and storage access |
| `mfa-reset <email>` | operator, on request | Removes MFA and signs out everywhere after out-of-band identity check |
| `legal-hold <email> on\|off "<reason>"` | operator | Blocks or allows account deletion |
| `migrate` | optional | Applies migrations (the server also does this at start) |

## Email
The application writes all mail (invitations, password reset, reminders) to the `outbox` table in the same transaction as the action. A worker delivers it:
```
SMTP_URL=smtps://user:password@smtp.example.com:465 MAIL_FROM="Gia Phả <no-reply@giapha.example.vn>" node apps/api/dist/jobs.js mail
```
Run it every minute (cron or a systemd timer). Several workers can run safely (rows are claimed with `SKIP LOCKED`); failures are retried with exponential backoff up to 8 attempts. Without SMTP credentials mail stays queued: administrators can still share invitation links or QR codes directly, but password-reset emails will not arrive. SMTP credentials are deployment-specific and not part of this repository.

## Upgrades
1. Back up (docs/operations/backup-restore.md). 2. Deploy the new version; migrations apply on start. 3. Check `/healthz`. Rollback = previous image + restore if a migration was applied (migrations are forward-only).

## Development
```
npm install
npm run dev:api     # API on :3000 with embedded PGlite (./.pglite-data)
npm run dev:web     # Vite on :5173, proxies API paths to :3000
```
