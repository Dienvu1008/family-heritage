# ADR 0009: Device sessions, TOTP MFA, database-backed rate limiting

Status: accepted

## Sessions
Explicit cookie vs bearer session modes; a token is valid only in the channel it was issued for. 30-day absolute and 14-day idle expiry. Users list and revoke devices. No refresh tokens (server-side opaque sessions are revocable immediately).

## MFA
TOTP (RFC 6238) via the maintained `otpauth` library, SHA-1/6 digits/30 s for authenticator-app compatibility. Secret encrypted at rest with AES-256-GCM (Node crypto) under `FH_SECRET_KEY` (required in production). Replay protection by storing the last accepted time step. 10 single-use recovery codes stored as SHA-256 hashes. 5 attempts per login challenge, 10 failures lock verification for 15 minutes. Activation signs out other devices.
Step-up: governance actions (grant, revoke others, invite, clan settings, change password, recovery-code rotation) require a second factor within 15 minutes for accounts with MFA. Clans can require MFA for everyone performing governance actions; an administrator cannot enable this without MFA, and cannot disable MFA while such a clan applies to them.
Rejected: WebAuthn/passkeys now (better phishing resistance, but more client work on four platforms; planned next), SMS codes (SIM swap, cost).
Recovery when all factors are lost: an operator procedure (verify identity out of band, `node apps/api/dist/jobs.js mfa-reset <email>`, audited) — deliberately not self-service, so a stolen mailbox cannot remove MFA.

## Rate limiting
`@fastify/rate-limit` with a custom store on an UNLOGGED PostgreSQL table: one atomic upsert per counted request; limits are shared by all API instances without new infrastructure. Fails open if the database is unreachable (the request would fail anyway). Redis was rejected for now: an extra service to operate for a workload of family-sized traffic; the store interface allows swapping it in. Per-process memory store remains available (`RATE_LIMIT_STORE=memory`).
