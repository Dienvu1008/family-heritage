# Privacy model

## Data categories
| Category | Examples | Default visibility |
|---|---|---|
| Personal workspace | PERSONAL persons, PERSONAL claims, PRIVATE notes, PERSONAL media | Owner only, including from administrators |
| Shared records | SHARED persons, PROPOSED/OFFICIAL/SUPERSEDED claims, SHARED notes and media | Accounts with read permission on the record's branch (or clan) |
| Proposed | PROPOSED claims | Same as shared, labelled "pending" |
| Official | OFFICIAL claims | Same as shared, labelled "official" |
| Location | grave coordinates, access instructions | Exact only for `grave.read_exact` (EDITOR+) or when marked MEMBERS |
| Account data | email, display name, password hash, sessions | Self; email visible to those who manage grants |

Personal ≠ draft: personal records may stay private forever. Sharing is an explicit owner action with a confirmation dialog; nothing becomes shared implicitly.

## Where privacy is enforced
- Backend only. All reads go through `VISIBLE()` (persons) or owner-only queries (notes, personal media). The UI never receives data it must hide.
- Search, ancestor/descendant traversal, relationship lists, exports, reminders and audit entries all reuse the same predicate or exclude private content by construction (tests in invariants PR-1…PR-6).
- The service worker caches only the application shell; API responses are not cached on the device (see docs/architecture/offline.md).

## Living persons
Exports withhold everything except the name for persons not recorded as deceased. The UI shows all shared data to authorised members; clans should agree on what to record about living relatives.

## Retention and deletion
- Notes: owners can permanently delete their own notes.
- Media: soft delete (no longer served); blobs remain for backup and are purged by an operator retention job (planned; not implemented).
- Claims, relationships, grants, audit entries: never deleted (historical integrity). Erasure requests for a living person's data need an operator procedure (planned: redaction tool that replaces values with a tombstone and records the legal basis in the audit log).
- Accounts: deletion endpoint is planned; today an operator can revoke all grants and sessions.

## Encryption
- In transit: TLS at the reverse proxy is required in production (cookies get `Secure` when PUBLIC_URL is https).
- At rest: use encrypted volumes / managed PostgreSQL encryption and encrypted object storage. Application-level field encryption was evaluated and not adopted: it would break search and recursive queries, and keys would live on the same server, which adds little against the realistic threats (stolen backups are covered by encrypting backups; see operations/backup-restore.md). No custom cryptography is used anywhere; passwords use Node's scrypt and tokens use `crypto.randomBytes` + SHA-256.

## Legal context (not legal advice)
- Vietnam: Law on Personal Data Protection No. 91/2025/QH15, in force since 1 January 2026, with implementing Decree 356/2025/ND-CP, which replaced Decree 13/2023/ND-CP ([LuatVietnam](https://english.luatvietnam.vn/legal-updates/the-latest-law-on-personal-data-protection-and-the-guiding-documents-892-106778-article.html), [Tilleke & Gibbins](https://www.tilleke.com/insights/vietnams-new-personal-data-protection-law-a-closer-look/), [Vietnam Law Magazine](https://vietnamlawmagazine.vn/new-legal-framework-on-personal-data-protection-in-vietnam-78691.html)). Summaries describe consent as the main legal basis, impact assessment filings, and breach notification within 72 hours ([DSALTA summary](https://help.dsalta.com/frameworks/vietnam-pdpl/overview)). Content was rephrased for compliance with licensing restrictions.
- EU users: GDPR applies to living persons' data; deceased persons are generally outside GDPR, but national rules vary.
- **This project does not claim compliance with any law.** Operators must do their own assessment (consent flows for adding living relatives, impact assessment, breach procedure, data subject requests). The features above (owner-only data, audit trail, minimal exports, location privacy) are designed to make compliance achievable.
