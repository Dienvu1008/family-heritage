import type { FastifyInstance } from 'fastify';
import { authorizeWith, scopeContains } from '@fh/core';
import { OfflineCheckBody, OfflineSnapshotQuery } from '@fh/contracts';
import { HttpError, type Kit } from '../kit.js';
import { presentLocation } from './graves.js';

/** Hours an offline snapshot may be shown without reconnecting (docs/architecture/offline.md). */
export const OFFLINE_LEASE_HOURS = 72;
export const MAX_OFFLINE_PERSONS = 5000;

/**
 * Offline viewing snapshots with bounded authorization leases.
 * Contents: shared persons of one branch subtree (or the clan), relationships among them, OFFICIAL facts
 * only, memorials, graves with the location precision the user is allowed to see. Never included:
 * personal records (of anyone), notes, pending/rejected claims, media files, exact coordinates without
 * grave.read_exact, audit data.
 */
export async function registerOffline(app: FastifyInstance, kit: Kit) {
  const { db } = kit;

  app.get('/clans/:clanId/offline-snapshot', async (req) => {
    const c = await kit.clanRequest(req);
    const { branchId = null } = OfflineSnapshotQuery.parse(req.query);
    c.checkBranch(branchId);
    c.require('person.read', branchId);
    const inScope = (b: string | null) => branchId === null || (b !== null && scopeContains(c.ctx.tree, c.scope(branchId), c.scope(b)));
    const persons = (await db.query<any>(
      `SELECT p.* FROM persons p WHERE ${kit.VISIBLE('p')} AND p.state IN ('SHARED','PROPOSED','APPROVED','OFFICIAL') ORDER BY p.full_name LIMIT ${MAX_OFFLINE_PERSONS + 1}`,
      kit.visParams(c))).rows.filter(p => inScope(p.branch_id));
    if (persons.length > MAX_OFFLINE_PERSONS) throw new HttpError(413, 'snapshot_too_large', `Choose a smaller branch (at most ${MAX_OFFLINE_PERSONS} persons)`);
    const ids = persons.map(p => p.id);
    const [rels, facts, memorials, graves] = await Promise.all([
      db.query<any>(`SELECT id, type, person_a, person_b, subtype, certainty, start_date FROM relationships WHERE clan_id=$1 AND person_a = ANY($2::uuid[]) AND person_b = ANY($2::uuid[])`, [c.clanId, ids]),
      db.query<any>(`SELECT person_id, field, value, confidence FROM claims WHERE clan_id=$1 AND status='OFFICIAL' AND person_id = ANY($2::uuid[])`, [c.clanId, ids]),
      db.query<any>(`SELECT person_id, lunar_month, lunar_day, lunar_leap, leap_policy, day30_policy FROM memorials WHERE clan_id=$1 AND person_id = ANY($2::uuid[])`, [c.clanId, ids]),
      db.query<any>(`SELECT g.*, array_agg(gp.person_id) AS person_ids FROM graves g JOIN grave_persons gp ON gp.grave_id = g.id
        WHERE g.clan_id=$1 AND gp.person_id = ANY($2::uuid[]) GROUP BY g.id`, [c.clanId, ids]),
    ]);
    const issuedAt = kit.now(), expiresAt = new Date(issuedAt.getTime() + OFFLINE_LEASE_HOURS * 3600_000);
    const lease = await db.query<any>('INSERT INTO offline_leases (account_id, session_id, clan_id, branch_id, issued_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
      [c.acct.id, c.acct.sessionId, c.clanId, branchId, issuedAt, expiresAt]);
    const clan = (await db.query<any>('SELECT name FROM clans WHERE id=$1', [c.clanId])).rows[0];
    return {
      lease: { id: lease.rows[0].id, clanId: c.clanId, branchId, issuedAt, expiresAt, serverTime: issuedAt },
      data: {
        clanName: clan.name, branchName: branchId ? c.ctx.branchIds.includes(branchId) ? (await db.query<any>('SELECT name FROM branches WHERE id=$1', [branchId])).rows[0].name : null : null,
        persons: persons.map(p => ({ id: p.id, fullName: p.full_name, sex: p.sex, branchId: p.branch_id, isDeceased: p.is_deceased })),
        relationships: rels.rows.map(r => ({ id: r.id, type: r.type, personA: r.person_a, personB: r.person_b, subtype: r.subtype, certainty: r.certainty, startDate: r.start_date })),
        facts: facts.rows.map(f => ({ personId: f.person_id, field: f.field, value: f.value, confidence: f.confidence })),
        memorials: memorials.rows.map(m => ({ personId: m.person_id, lunarMonth: m.lunar_month, lunarDay: m.lunar_day, lunarLeap: m.lunar_leap, leapPolicy: m.leap_policy, day30Policy: m.day30_policy })),
        graves: graves.rows.filter(g => inScope(g.branch_id) || g.branch_id === null).map(g => {
          const exact = authorizeWith(c.ctx.effective, c.ctx.tree, c.acct.id, 'grave.read_exact', c.scope(g.branch_id)).allowed;
          const loc = presentLocation(g, exact);
          return { id: g.id, cemetery: g.cemetery, personIds: g.person_ids, status: g.status, location: loc.location, accessInstructions: loc.accessInstructions };
        }),
      },
    };
  });

  /** On reconnect: which leases are still valid? Revoked/expired ones must be deleted by the client. */
  app.post('/offline/leases/check', async (req) => {
    const a = await kit.authenticate(req);
    const { leaseIds } = OfflineCheckBody.parse(req.body);
    const rows = (await db.query<any>(
      `SELECT l.*, s.revoked_at AS session_revoked FROM offline_leases l JOIN sessions s ON s.id = l.session_id WHERE l.id = ANY($1::uuid[]) AND l.account_id=$2`,
      [leaseIds, a.id])).rows;
    const out: Array<{ id: string; status: 'VALID' | 'EXPIRED' | 'REVOKED' }> = [];
    for (const id of leaseIds) {
      const l = rows.find(r => r.id === id);
      if (!l || l.revoked_at || l.session_revoked) { out.push({ id, status: 'REVOKED' }); continue; }
      if (new Date(l.expires_at) <= kit.now()) { out.push({ id, status: 'EXPIRED' }); continue; }
      // Re-evaluate current authorization: membership or scope may have changed since download.
      const ctx = await kit.loadCtx(db, l.clan_id);
      const ok = authorizeWith(ctx.effective, ctx.tree, a.id, 'person.read', { clanId: l.clan_id, branchId: l.branch_id }).allowed;
      if (!ok) {
        await db.query('UPDATE offline_leases SET revoked_at=$2 WHERE id=$1', [id, kit.now()]);
        out.push({ id, status: 'REVOKED' });
      } else out.push({ id, status: 'VALID' });
    }
    return { serverTime: kit.now(), leases: out };
  });

  app.post('/offline/leases/:id/release', async (req, reply) => {
    const a = await kit.authenticate(req);
    await db.query('UPDATE offline_leases SET revoked_at=$3 WHERE id=$1 AND account_id=$2 AND revoked_at IS NULL', [(req.params as any).id, a.id, kit.now()]);
    return reply.status(204).send();
  });
}
