# Data lifecycle: deletion, anonymisation, retention

Implementation: `apps/api/src/lifecycle.ts`, routes in `apps/api/src/routes/account.ts`, jobs in `apps/api/src/jobs.ts`. Tests: `apps/api/test/lifecycle.test.ts`.

## What belongs to whom
| Data | Belongs to | On personal-workspace deletion | On account deletion |
|---|---|---|---|
| PERSONAL persons, PERSONAL claims (drafts), PRIVATE notes, PERSONAL media | the account | deleted (media blobs after retention) | deleted |
| Proposals (PROPOSED claims) | shared review process | kept | withdrawn: value kept immutable, hidden from others |
| Official / superseded / rejected claims, shared persons, relationships, shared media, graves | the clan (family history) | kept | kept, attributed to "Tài khoản đã xoá" |
| SHARED notes | discussion on a shared record | kept | kept, anonymised author |
| Audit log | the clan | append-only | kept (actor id now points to the anonymised account) |
| Grants, identity links, pending invitations, reminders, sessions, MFA, verification/reset tokens | the account | – | revoked / deleted |
| Account email, name, password | the account | – | replaced: `deleted+<id>@deleted.invalid`, "Tài khoản đã xoá", unusable password |

Rationale: genealogy is shared memory. One person leaving must not erase relatives' records that others contributed to or rely on. Official facts are protected by database triggers and can only be superseded through review.

A living person who wants their *own* genealogy record changed or removed (not their account) asks a clan administrator; administrators can supersede facts and the operator procedure below covers legal erasure requests.

## Workflows
1. **Personal workspace in one clan** — `POST /clans/:id/workspace/delete`. Default `dryRun: true` returns counts. `dryRun: false` + password (+ recent MFA) deletes immediately. The clan audit log records that it happened, never what.
2. **Account deletion** — `GET /account/deletion` shows a preview and blockers. `POST /account/deletion { password, confirm: "DELETE" }` (+ recent MFA) creates a request with a cooling-off period (`DELETION_COOLING_DAYS`, default 7) and emails the account. `POST /account/deletion/cancel` cancels. The daily job `jobs.js deletions` executes due requests; `--dry-run` prints the effect.
3. **Blockers** — sole administrator of a clan (appoint another administrator first, so the clan is not orphaned); legal hold.
4. **Legal hold** — `OPERATOR_NAME=<who> jobs.js legal-hold <email> on "<reason>"`; audited; blocks execution (request becomes BLOCKED) until released with `off`.

## Media retention
Deleting media is a soft delete (not served any more). `jobs.js purge-media` (daily) removes the stored objects (original, display copy, thumbnail) of media deleted more than `MEDIA_RETENTION_DAYS` (default 30) ago and marks them purged. Backups taken during the retention window still contain them; backup retention (operations/backup-restore.md) bounds how long.

## Irreversibility
Execution of account deletion is irreversible and requires: the user's password, a typed confirmation, recent MFA if enabled, an elapsed cooling-off period, no legal hold, and a scheduled job run. There is no administrator endpoint that deletes other people's accounts.

## Limits
- Data in backups persists until backups expire; restoring a backup made before a deletion would bring the data back. After a restore, re-run `jobs.js deletions` and re-apply completed requests listed in `deletion_requests` (status COMPLETED) — automated replay is in the backlog.
- Not legal advice: operators decide retention periods and legal-hold policies for their jurisdiction.
