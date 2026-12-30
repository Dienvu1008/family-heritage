/**
 * Personal data lifecycle (docs/security/data-lifecycle.md).
 *
 * Separates what belongs to a person from what belongs to the family:
 *  - Personal workspace (PERSONAL persons, PERSONAL claims, PRIVATE notes, PERSONAL media): deleted.
 *  - Contributions to shared history (shared persons, submitted/official claims, shared media, audit):
 *    kept, attributed to an anonymised account ("Tài khoản đã xoá"). Family history is never destroyed
 *    because one contributor leaves.
 *  - Unreviewed proposals: withdrawn (kept immutable, hidden from others).
 *  - Account: anonymised (email, name, password, MFA, sessions removed), grants revoked.
 *
 * Every operation has a dry-run that returns exactly what would happen.
 */
import type { Queryable } from './db.js';
import type { Storage } from './storage.js';

export interface DeletionPreview {
  personalPersons: number;
  personalClaims: number;
  privateNotes: number;
  sharedNotesAnonymised: number;
  personalMedia: number;
  proposalsWithdrawn: number;
  sharedContributionsKept: { claims: number; persons: number; media: number };
  grantsRevoked: number;
  identityLinksRevoked: number;
  pendingInvitationsRevoked: number;
  /** Reasons the request cannot be executed (e.g. sole administrator of a clan). */
  blockers: Array<{ code: 'SOLE_CLAN_ADMIN' | 'LEGAL_HOLD'; clanId?: string; clanName?: string }>;
}

const n = async (q: Queryable, sql: string, p: unknown[]) => Number((await q.query<any>(sql, p)).rows[0].n);

/** Personal-workspace items of an account, optionally limited to one clan. */
function scope(clanId: string | null) {
  return clanId ? { clause: ' AND clan_id = $2', params: (id: string) => [id, clanId] } : { clause: '', params: (id: string) => [id] };
}

export async function workspacePreview(q: Queryable, accountId: string, clanId: string | null) {
  const s = scope(clanId);
  return {
    personalPersons: await n(q, `SELECT count(*) AS n FROM persons WHERE owner_id=$1 AND state NOT IN ('SHARED','PROPOSED','APPROVED','OFFICIAL')${s.clause}`, s.params(accountId)),
    personalClaims: await n(q, `SELECT count(*) AS n FROM claims WHERE author_id=$1 AND status='PERSONAL'${s.clause}`, s.params(accountId)),
    privateNotes: await n(q, `SELECT count(*) AS n FROM notes WHERE owner_id=$1 AND visibility='PRIVATE'${s.clause}`, s.params(accountId)),
    personalMedia: await n(q, `SELECT count(*) AS n FROM media WHERE owner_id=$1 AND visibility='PERSONAL' AND deleted_at IS NULL${s.clause}`, s.params(accountId)),
  };
}

/** Deletes the personal workspace (in one clan or everywhere). Media blobs are deleted by the purge job. */
export async function deleteWorkspace(q: Queryable, accountId: string, clanId: string | null, now: Date) {
  const s = scope(clanId);
  const p = s.params(accountId);
  const persons = (await q.query<any>(`SELECT id FROM persons WHERE owner_id=$1 AND state NOT IN ('SHARED','PROPOSED','APPROVED','OFFICIAL')${s.clause}`, p)).rows.map(r => r.id);
  // Claims on personal persons are necessarily PERSONAL (submission requires a shared person).
  await q.query(`DELETE FROM claim_evidence WHERE claim_id IN (SELECT id FROM claims WHERE author_id=$1 AND status='PERSONAL'${s.clause})`, p);
  await q.query(`DELETE FROM claims WHERE author_id=$1 AND status='PERSONAL'${s.clause}`, p);
  await q.query(`DELETE FROM notes WHERE owner_id=$1 AND visibility='PRIVATE'${s.clause}`, p);
  await q.query(`DELETE FROM notes WHERE person_id = ANY($1::uuid[])`, [persons]);
  await q.query(`UPDATE media SET deleted_at=$${p.length + 1}, person_id=NULL WHERE owner_id=$1 AND visibility='PERSONAL' AND deleted_at IS NULL${s.clause}`, [...p, now]);
  // Any media still attached to a personal person (cannot be shared, but be thorough) is detached.
  await q.query(`UPDATE media SET person_id=NULL WHERE person_id = ANY($1::uuid[])`, [persons]);
  await q.query(`DELETE FROM persons WHERE id = ANY($1::uuid[])`, [persons]);
  return { personsDeleted: persons.length };
}

export async function accountPreview(q: Queryable, accountId: string): Promise<DeletionPreview> {
  const w = await workspacePreview(q, accountId, null);
  const sole = await q.query<any>(
    `SELECT c.id, c.name FROM grants g JOIN clans c ON c.id = g.clan_id
     WHERE g.subject_id=$1 AND g.role='CLAN_ADMIN' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > now())
       AND NOT EXISTS (SELECT 1 FROM grants o WHERE o.clan_id=g.clan_id AND o.role='CLAN_ADMIN' AND o.subject_id<>$1
                       AND o.revoked_at IS NULL AND (o.expires_at IS NULL OR o.expires_at > now()))`, [accountId]);
  const hold = (await q.query<any>('SELECT legal_hold_at FROM accounts WHERE id=$1', [accountId])).rows[0]?.legal_hold_at;
  return {
    ...w,
    sharedNotesAnonymised: await n(q, `SELECT count(*) AS n FROM notes WHERE owner_id=$1 AND visibility='SHARED'`, [accountId]),
    proposalsWithdrawn: await n(q, `SELECT count(*) AS n FROM claims WHERE author_id=$1 AND status='PROPOSED'`, [accountId]),
    sharedContributionsKept: {
      claims: await n(q, `SELECT count(*) AS n FROM claims WHERE author_id=$1 AND status IN ('OFFICIAL','SUPERSEDED','REJECTED','WITHDRAWN')`, [accountId]),
      persons: await n(q, `SELECT count(*) AS n FROM persons WHERE owner_id=$1 AND state IN ('SHARED','PROPOSED','APPROVED','OFFICIAL')`, [accountId]),
      media: await n(q, `SELECT count(*) AS n FROM media WHERE owner_id=$1 AND visibility='SHARED' AND deleted_at IS NULL`, [accountId]),
    },
    grantsRevoked: await n(q, `SELECT count(*) AS n FROM grants WHERE subject_id=$1 AND revoked_at IS NULL`, [accountId]),
    identityLinksRevoked: await n(q, `SELECT count(*) AS n FROM person_links WHERE account_id=$1 AND status IN ('PENDING','VERIFIED')`, [accountId]),
    pendingInvitationsRevoked: await n(q, `SELECT count(*) AS n FROM invitations WHERE created_by=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND declined_at IS NULL AND expires_at > now()`, [accountId]),
    blockers: [
      ...sole.rows.map(r => ({ code: 'SOLE_CLAN_ADMIN' as const, clanId: r.id, clanName: r.name })),
      ...(hold ? [{ code: 'LEGAL_HOLD' as const }] : []),
    ],
  };
}

/** Executes an account deletion. Caller must hold a transaction and have re-checked blockers. */
export async function executeAccountDeletion(q: Queryable, accountId: string, now: Date) {
  const preview = await accountPreview(q, accountId);
  if (preview.blockers.length) return { executed: false as const, preview };
  await deleteWorkspace(q, accountId, null, now);
  await q.query(`UPDATE claims SET status='WITHDRAWN', updated_at=$2 WHERE author_id=$1 AND status='PROPOSED'`, [accountId, now]);
  await q.query(`UPDATE grants SET revoked_at=$2, revoked_by=$1 WHERE subject_id=$1 AND revoked_at IS NULL`, [accountId, now]);
  await q.query(`UPDATE person_links SET status='REVOKED', decided_at=$2 WHERE account_id=$1 AND status='VERIFIED'`, [accountId, now]);
  await q.query(`UPDATE person_links SET status='REJECTED', decided_at=$2 WHERE account_id=$1 AND status='PENDING'`, [accountId, now]);
  await q.query(`UPDATE invitations SET revoked_at=$2 WHERE created_by=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND declined_at IS NULL`, [accountId, now]);
  await q.query(`DELETE FROM reminder_subscriptions WHERE account_id=$1`, [accountId]);
  await q.query(`DELETE FROM mfa_recovery_codes WHERE account_id=$1`, [accountId]);
  await q.query(`DELETE FROM email_verifications WHERE account_id=$1`, [accountId]);
  await q.query(`DELETE FROM password_resets WHERE account_id=$1`, [accountId]);
  await q.query(`UPDATE sessions SET revoked_at=$2 WHERE account_id=$1 AND revoked_at IS NULL`, [accountId, now]);
  await q.query(
    `UPDATE accounts SET email = 'deleted+' || id || '@deleted.invalid', display_name = 'Tài khoản đã xoá', password_hash = 'deleted',
       email_verified_at = NULL, mfa_secret_enc = NULL, mfa_pending_secret_enc = NULL, mfa_enabled_at = NULL, deleted_at = $2 WHERE id = $1`,
    [accountId, now]);
  // Pending outbound mail to this person is not sent anymore.
  await q.query(`DELETE FROM outbox WHERE sent_at IS NULL AND recipient = (SELECT email FROM accounts WHERE id=$1)`, [accountId]);
  return { executed: true as const, preview };
}

/** Deletes stored objects of media soft-deleted before `before` (retention), marking them purged. */
export async function purgeDeletedMedia(q: Queryable, storage: Storage, before: Date, now: Date, limit = 500) {
  const rows = (await q.query<any>('SELECT id, storage_key, display_key, thumb_key FROM media WHERE deleted_at IS NOT NULL AND purged_at IS NULL AND deleted_at < $1 ORDER BY deleted_at LIMIT $2', [before, limit])).rows;
  let purged = 0, failed = 0;
  for (const m of rows) {
    try {
      for (const k of [m.storage_key, m.display_key, m.thumb_key]) if (k) await storage.delete(k).catch((e: Error) => { if (e.message !== 'not found') throw e; });
      await q.query('UPDATE media SET purged_at=$2 WHERE id=$1', [m.id, now]);
      purged++;
    } catch { failed++; } // retried on the next run
  }
  return { purged, failed };
}

import type { Db } from './db.js';
import { createHash } from 'node:crypto';

/**
 * Runs due deletion requests (cooling-off period elapsed). Requests that hit a blocker (sole clan
 * administrator, legal hold) are marked BLOCKED with the reason and are not executed.
 * dryRun: reports what would happen without changing anything.
 */
export async function processDeletionRequests(db: Db, now: Date, dryRun = false) {
  const due = (await db.query<any>("SELECT id, account_id FROM deletion_requests WHERE status='PENDING' AND execute_after <= $1 ORDER BY requested_at", [now])).rows;
  const results: Array<{ requestId: string; outcome: 'COMPLETED' | 'BLOCKED' | 'WOULD_COMPLETE' | 'WOULD_BLOCK'; preview: DeletionPreview }> = [];
  for (const d of due) {
    if (dryRun) {
      const preview = await accountPreview(db, d.account_id);
      results.push({ requestId: d.id, outcome: preview.blockers.length ? 'WOULD_BLOCK' : 'WOULD_COMPLETE', preview });
      continue;
    }
    const r = await db.tx(async q => {
      const lock = await q.query<any>("SELECT status FROM deletion_requests WHERE id=$1 FOR UPDATE", [d.id]);
      if (lock.rows[0].status !== 'PENDING') return null;
      const out = await executeAccountDeletion(q, d.account_id, now);
      if (!out.executed) {
        await q.query("UPDATE deletion_requests SET status='BLOCKED', blocked_reason=$2 WHERE id=$1", [d.id, out.preview.blockers.map(b => b.code).join(',')]);
        return { outcome: 'BLOCKED' as const, preview: out.preview };
      }
      await q.query("UPDATE deletion_requests SET status='COMPLETED', executed_at=$2, report=$3 WHERE id=$1", [d.id, now, JSON.stringify(out.preview)]);
      await q.query("INSERT INTO audit_log (clan_id, actor_id, action, target_type, target_id) VALUES (NULL, $1, 'account.deleted', 'account', $2)", [d.account_id, String(d.account_id)]);
      return { outcome: 'COMPLETED' as const, preview: out.preview };
    });
    if (r) results.push({ requestId: d.id, ...r });
  }
  return results;
}

/** Backup/restore verification: every live media object exists and matches its recorded SHA-256. */
export async function verifyMedia(db: Db, storage: Storage, clanId?: string) {
  const rows = (await db.query<any>('SELECT id, storage_key, sha256, display_key, thumb_key FROM media WHERE purged_at IS NULL AND ($1::uuid IS NULL OR clan_id = $1)', [clanId ?? null])).rows;
  const missing: string[] = [], corrupt: string[] = [];
  for (const m of rows) {
    try {
      const data = await storage.get(m.storage_key);
      if (createHash('sha256').update(data).digest('hex') !== m.sha256) corrupt.push(m.id);
      for (const k of [m.display_key, m.thumb_key]) if (k) await storage.get(k);
    } catch { missing.push(m.id); }
  }
  return { checked: rows.length, missing, corrupt };
}
