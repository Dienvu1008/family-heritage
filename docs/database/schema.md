# Database schema

Migrations: `apps/api/migrations/NNN_*.sql`, applied in order by `migrate()` (apps/api/src/db.ts) inside one transaction each, serialised across processes by an advisory lock and recorded in `schema_migrations`. Migrations are forward-only; never edit an applied migration — add a new one.

| Migration | Contents |
|---|---|
| 001_foundation | accounts, sessions, clans, branches, grants, persons, relationships, audit_log + immutability triggers |
| 002_heritage | media, sources, claims (+ guard trigger, one-official index), claim_evidence, claim_reviews, invitations, person_links, memorials, graves, grave_persons, grave_events, notes, outbox, reminder_subscriptions, reminder_deliveries |
| 003_account_recovery | password_resets |
| 004_email_verification | accounts.email_verified_at, email_verifications |

## Tenant isolation pattern
Clan-owned tables have `clan_id` and `UNIQUE (clan_id, id)`; foreign keys between clan-owned rows are composite `(clan_id, x_id) REFERENCES t (clan_id, id)`, so the database rejects cross-clan references even if application code has a bug.

## Integrity enforced in the database
- `relationships`: no self edge, SPOUSE ordered (a < b), subtype valid for type, dedupe unique index.
- `grants`: CLAN_ADMIN only at clan scope; only the founder grant may lack a parent; no DELETE (trigger).
- `audit_log`: no UPDATE / DELETE / TRUNCATE (triggers).
- `claims`: one OFFICIAL per (person, field); value immutable after leaving PERSONAL; legal status transitions only; no DELETE.
- `invitations`: at most one terminal state; accepted_at ⇔ accepted_by.
- `person_links`: one VERIFIED link per person and per (clan, account).
- `graves`: lat/lng both or neither, ranges checked; relocation target in same clan.
- `media`: sha256 format, positive size; blobs are not stored in the database.

## Indexes (driven by measured queries, docs/planning/capacity.md)
persons (clan_id, branch_id), persons (clan_id, lower(full_name) text_pattern_ops) for prefix search; relationships (clan_id, person_a) and (clan_id, person_b) for both traversal directions; claims (clan_id, person_id) and partial (clan_id, status) WHERE PROPOSED for the review queue; grants (clan_id), (subject_id); audit_log (clan_id, at).

Known limit: name search uses `LIKE '%q%'` (substring) which cannot use the prefix index on large clans. At 20 000 persons it measured p95 ≈ 16 ms on PGlite; for much larger tenants add `pg_trgm` + GIN and Vietnamese diacritic folding (`unaccent`) — tracked in the roadmap.
