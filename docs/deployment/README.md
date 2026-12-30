# Deployment

## Requirements
- Node.js 22+ (24 recommended) or the container image.
- PostgreSQL 15+ (17 tested) with `gen_random_uuid()` (built in since 13).
- HTTPS reverse proxy (Caddy, nginx, a managed load balancer). Required for the Secure cookie.
- Persistent volume for uploads (or an S3-compatible bucket once the adapter is added).
- An SMTP relay or mail API for the outbox worker (not bundled; see "Email").

## Configuration (environment variables)
| Variable | Required | Default | Meaning |
|---|---|---|---|
| NODE_ENV | prod | – | `production` enables logging and requires the two below |
| DATABASE_URL | prod | – | PostgreSQL connection string. If unset (dev only) an embedded PGlite at PGLITE_DIR is used |
| PUBLIC_URL | prod | http://localhost:5173 | External https URL; used in invitation/reset links; `https://` turns on the Secure cookie flag |
| PORT / HOST | | 3000 / 127.0.0.1 | Listen address (container sets HOST=0.0.0.0) |
| WEB_DIR | | – | Serve the built web client from this directory |
| UPLOAD_DIR | | ./uploads | Media storage directory |
| MAX_UPLOAD_MB | | 25 | Upload limit |
| TRUST_PROXY | | – | `1` behind a reverse proxy so rate limits use the client IP |
| PGLITE_DIR | | ./.pglite-data | Embedded database directory (development) |

Secrets (DATABASE_URL) come from the platform's secret store; never commit `.env` files.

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
Daily (e.g. 06:00 Asia/Ho_Chi_Minh): `node apps/api/dist/jobs.js reminders` — queues memorial reminder emails into `outbox`.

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
