import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  CLAIM_FIELDS, CONFIDENCE, DATE_FIELDS, SHARED_CLAIM_STATUS, DateValidationError, nextStatus, validateHistoricalDate,
  type ClaimField, type ClaimStatus, type ClaimTransition,
} from '@fh/core';
import { HttpError, SHARED_STATES, type ClanReq, type Kit } from '../kit.js';
import type { Queryable } from '../db.js';

export const historicalDate = z.object({
  calendar: z.enum(['SOLAR', 'LUNAR']), year: z.number().int(), month: z.number().int().nullish(), day: z.number().int().nullish(),
  leap: z.boolean().optional(), qualifier: z.enum(['EXACT', 'ABOUT', 'BEFORE', 'AFTER']).default('EXACT'), original: z.string().max(500).nullish(),
});

export function parseDate(v: unknown) {
  try { return validateHistoricalDate(historicalDate.parse(v)); }
  catch (e) { if (e instanceof DateValidationError) throw new HttpError(422, 'invalid_date', e.message); throw e; }
}

/** Normalise and validate the claim value for a field. The value is separate from its reliability. */
export function parseClaimValue(field: ClaimField, raw: unknown): Record<string, unknown> {
  const v = z.record(z.string(), z.unknown()).parse(raw);
  if (DATE_FIELDS.has(field)) return { date: parseDate(v.date) };
  if (field === 'SEX') return { sex: z.enum(['MALE', 'FEMALE', 'OTHER', 'UNKNOWN']).parse(v.sex) };
  if (field === 'GENERATION_NUMBER' || field === 'ORDER_AMONG_SIBLINGS') return { number: z.number().int().min(0).max(500).parse(v.number) };
  const max = field === 'BIOGRAPHY' ? 20000 : 500;
  return { text: z.string().trim().min(1).max(max).parse(v.text) };
}

const claimDto = (r: any) => ({
  id: r.id, personId: r.person_id, field: r.field, value: r.value, confidence: r.confidence, status: r.status, origin: r.origin,
  note: r.note, authorId: r.author_id, supersededBy: r.superseded_by, createdAt: r.created_at, updatedAt: r.updated_at,
});

export async function registerClaims(app: FastifyInstance, kit: Kit) {
  const { db } = kit;
  const uuid = z.uuid();

  // ---- sources (provenance) ----
  const canSubmitAnywhere = (c: ClanReq) => c.can('claim.submit', null) || c.ctx.branchIds.some(b => c.can('claim.submit', b));

  app.post('/clans/:clanId/sources', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const b = z.object({
      kind: z.enum(['GENEALOGY_BOOK', 'DOCUMENT', 'CIVIL_RECORD', 'GRAVESTONE', 'ORAL', 'PHOTO', 'OTHER']),
      title: z.string().trim().min(1).max(300), citation: z.string().max(5000).default(''), mediaId: uuid.nullish(),
    }).parse(req.body);
    if (!canSubmitAnywhere(c)) throw new HttpError(403, 'forbidden', 'Missing permission claim.submit');
    if (b.mediaId) {
      const m = await db.query<any>("SELECT owner_id, visibility FROM media WHERE id=$1 AND clan_id=$2 AND deleted_at IS NULL", [b.mediaId, c.clanId]);
      if (!m.rows[0] || (m.rows[0].visibility === 'PERSONAL' && m.rows[0].owner_id !== c.acct.id)) throw new HttpError(404, 'media_not_found');
      if (m.rows[0].visibility === 'PERSONAL') throw new HttpError(422, 'personal_media_cannot_be_shared_source');
    }
    const out = await db.tx(async q => {
      const r = await q.query<any>('INSERT INTO sources (clan_id, kind, title, citation, media_id, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *',
        [c.clanId, b.kind, b.title, b.citation, b.mediaId ?? null, c.acct.id]);
      await kit.audit(q, c.clanId, c.acct.id, 'source.create', 'source', r.rows[0].id, null, b);
      return r.rows[0];
    });
    return reply.status(201).send({ id: out.id, kind: out.kind, title: out.title, citation: out.citation, mediaId: out.media_id });
  });

  app.get('/clans/:clanId/sources', async (req) => {
    const c = await kit.clanRequest(req);
    // Sources can describe people in branches the caller cannot read: list only the caller's own
    // sources and those cited by shared claims on persons visible to the caller.
    const r = await db.query<any>(
      `SELECT s.id, s.kind, s.title, s.citation, s.media_id AS "mediaId", s.created_by AS "createdBy", s.created_at AS "createdAt"
       FROM sources s WHERE s.clan_id = $1 AND (s.created_by = $4 OR EXISTS (
         SELECT 1 FROM claim_evidence e JOIN claims cl ON cl.id = e.claim_id JOIN persons p ON p.id = cl.person_id
         WHERE e.source_id = s.id AND cl.status IN ('PROPOSED','OFFICIAL','SUPERSEDED') AND ${kit.VISIBLE('p')}))
       ORDER BY s.created_at DESC LIMIT 500`, kit.visParams(c));
    return r.rows;
  });

  // ---- claims ----
  async function loadClaim(c: ClanReq, id: string, q: Queryable = db, lock = false) {
    if (!uuid.safeParse(id).success) throw new HttpError(404, 'not_found');
    const r = await q.query<any>(`SELECT * FROM claims WHERE id=$1 AND clan_id=$2${lock ? ' FOR UPDATE' : ''}`, [id, c.clanId]);
    const claim = r.rows[0];
    if (!claim) throw new HttpError(404, 'not_found');
    const person = await kit.visiblePerson(c, claim.person_id, q).catch(() => null);
    const visible = claim.author_id === c.acct.id || (person && SHARED_CLAIM_STATUS.has(claim.status));
    if (!visible || !person) throw new HttpError(404, 'not_found');
    return { claim, person };
  }

  async function approve(q: Queryable, c: ClanReq, claim: any, person: any, reason: string) {
    const prev = await q.query<any>("SELECT * FROM claims WHERE person_id=$1 AND field=$2 AND status='OFFICIAL' FOR UPDATE", [claim.person_id, claim.field]);
    for (const p of prev.rows) {
      await q.query("UPDATE claims SET status='SUPERSEDED', superseded_by=$2, updated_at=$3 WHERE id=$1", [p.id, claim.id, kit.now()]);
    }
    await q.query("UPDATE claims SET status='OFFICIAL', updated_at=$2 WHERE id=$1", [claim.id, kit.now()]);
    await q.query("INSERT INTO claim_reviews (claim_id, reviewer_id, decision, reason) VALUES ($1,$2,'APPROVE',$3)", [claim.id, c.acct.id, reason]);
    // Update the person's display cache from the official value (the claim remains the source of truth).
    if (claim.field === 'FULL_NAME') await q.query('UPDATE persons SET full_name=$2, updated_at=$3 WHERE id=$1', [person.id, claim.value.text, kit.now()]);
    if (claim.field === 'SEX') await q.query('UPDATE persons SET sex=$2, updated_at=$3 WHERE id=$1', [person.id, claim.value.sex, kit.now()]);
    if (claim.field === 'DEATH_DATE') await q.query('UPDATE persons SET is_deceased=true, updated_at=$2 WHERE id=$1', [person.id, kit.now()]);
    await kit.audit(q, c.clanId, c.acct.id, 'claim.approve', 'claim', claim.id,
      prev.rows[0] ? { officialClaim: prev.rows[0].id, value: prev.rows[0].value } : null, { value: claim.value, field: claim.field }, reason);
  }

  app.post('/clans/:clanId/persons/:personId/claims', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const b = z.object({
      field: z.enum(CLAIM_FIELDS), value: z.unknown(), confidence: z.enum(CONFIDENCE).default('REPORTED'),
      note: z.string().max(5000).default(''), status: z.enum(['PERSONAL', 'PROPOSED']).default('PROPOSED'),
      sources: z.array(z.object({ sourceId: uuid, note: z.string().max(2000).default('') })).max(20).default([]),
      /** Reviewers may record and approve in one step; still a claim + review, never a silent overwrite. */
      approveReason: z.string().trim().min(1).max(2000).optional(),
    }).parse(req.body);
    const value = parseClaimValue(b.field, b.value);
    const out = await db.tx(async q => {
      const person = await kit.visiblePerson(c, (req.params as any).personId, q);
      const personShared = SHARED_STATES.includes(person.state);
      if (b.status === 'PROPOSED') {
        if (!personShared) throw new HttpError(422, 'person_is_private', 'Claims about a private person stay personal');
        c.require('claim.submit', person.branch_id);
      }
      if (b.approveReason) {
        if (b.status !== 'PROPOSED') throw new HttpError(422, 'approve_requires_proposed');
        c.require('claim.review', person.branch_id);
      }
      const r = await q.query<any>(
        `INSERT INTO claims (clan_id, person_id, field, value, confidence, status, note, author_id, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING *`,
        [c.clanId, person.id, b.field, JSON.stringify(value), b.confidence, b.status, b.note, c.acct.id, kit.now()]);
      const claim = r.rows[0];
      for (const s of b.sources) {
        const src = await q.query('SELECT 1 FROM sources WHERE id=$1 AND clan_id=$2', [s.sourceId, c.clanId]);
        if (!src.rows[0]) throw new HttpError(422, 'unknown_source');
        await q.query('INSERT INTO claim_evidence (claim_id, source_id, note, added_by) VALUES ($1,$2,$3,$4)', [claim.id, s.sourceId, s.note, c.acct.id]);
      }
      if (b.status === 'PROPOSED') {
        await kit.audit(q, c.clanId, c.acct.id, 'claim.submit', 'claim', claim.id, null, { personId: person.id, field: b.field, value, confidence: b.confidence });
      }
      if (b.approveReason) {
        await approve(q, c, claim, person, b.approveReason);
        claim.status = 'OFFICIAL';
      }
      return claim;
    });
    return reply.status(201).send(claimDto(out));
  });

  app.get('/clans/:clanId/persons/:personId/claims', async (req) => {
    const c = await kit.clanRequest(req);
    const person = await kit.visiblePerson(c, (req.params as any).personId);
    const r = await db.query<any>(
      `SELECT * FROM claims WHERE clan_id=$1 AND person_id=$2 AND (author_id=$3 OR status = ANY($4::text[])) ORDER BY field, created_at`,
      [c.clanId, person.id, c.acct.id, [...SHARED_CLAIM_STATUS]]);
    const ids = r.rows.map(x => x.id);
    const ev = await db.query<any>(
      `SELECT e.claim_id, e.note, s.id, s.kind, s.title, s.citation, s.media_id FROM claim_evidence e JOIN sources s ON s.id = e.source_id
       WHERE e.claim_id = ANY($1::uuid[])`, [ids]);
    const rv = await db.query<any>('SELECT claim_id, reviewer_id, decision, reason, at FROM claim_reviews WHERE claim_id = ANY($1::uuid[]) ORDER BY id', [ids]);
    return r.rows.map(x => ({
      ...claimDto(x),
      evidence: ev.rows.filter(e => e.claim_id === x.id).map(e => ({ sourceId: e.id, kind: e.kind, title: e.title, citation: e.citation, mediaId: e.media_id, note: e.note })),
      reviews: rv.rows.filter(v => v.claim_id === x.id).map(v => ({ reviewerId: v.reviewer_id, decision: v.decision, reason: v.reason, at: v.at })),
    }));
  });

  /** Summary per field: the official value plus whether other shared claims disagree (disputed). */
  app.get('/clans/:clanId/persons/:personId/facts', async (req) => {
    const c = await kit.clanRequest(req);
    const person = await kit.visiblePerson(c, (req.params as any).personId);
    const r = await db.query<any>("SELECT * FROM claims WHERE clan_id=$1 AND person_id=$2 AND status IN ('OFFICIAL','PROPOSED')", [c.clanId, person.id]);
    const out: Record<string, unknown> = {};
    for (const field of CLAIM_FIELDS) {
      const rows = r.rows.filter(x => x.field === field);
      if (!rows.length) continue;
      const official = rows.find(x => x.status === 'OFFICIAL');
      const pending = rows.filter(x => x.status === 'PROPOSED');
      const differs = pending.some(p => JSON.stringify(p.value) !== JSON.stringify(official?.value));
      out[field] = {
        official: official ? { claimId: official.id, value: official.value, confidence: official.confidence } : null,
        pendingCount: pending.length,
        state: official ? (differs ? 'DISPUTED' : official.confidence === 'VERIFIED' ? 'OFFICIAL_VERIFIED' : 'OFFICIAL') : 'PENDING',
      };
    }
    return out;
  });

  async function ownerTransition(req: any, t: ClaimTransition) {
    const c = await kit.clanRequest(req);
    const out = await db.tx(async q => {
      const { claim } = await loadClaim(c, req.params.claimId, q, true);
      if (claim.author_id !== c.acct.id) throw new HttpError(403, 'forbidden', 'Only the author can do this');
      const to = nextStatus(claim.status as ClaimStatus, t);
      if (!to) throw new HttpError(409, 'illegal_transition', `${claim.status} cannot ${t}`);
      if (t === 'SUBMIT') {
        const person = await kit.visiblePerson(c, claim.person_id, q);
        if (!SHARED_STATES.includes(person.state)) throw new HttpError(422, 'person_is_private');
        c.require('claim.submit', person.branch_id);
      }
      await q.query('UPDATE claims SET status=$2, updated_at=$3 WHERE id=$1', [claim.id, to, kit.now()]);
      if (t !== 'REOPEN') await kit.audit(q, c.clanId, c.acct.id, `claim.${t.toLowerCase()}`, 'claim', claim.id, { status: claim.status }, { status: to });
      return { ...claim, status: to };
    });
    return claimDto(out);
  }
  app.post('/clans/:clanId/claims/:claimId/submit', (req) => ownerTransition(req, 'SUBMIT'));
  app.post('/clans/:clanId/claims/:claimId/withdraw', (req) => ownerTransition(req, 'WITHDRAW'));
  app.post('/clans/:clanId/claims/:claimId/reopen', (req) => ownerTransition(req, 'REOPEN'));

  app.post('/clans/:clanId/claims/:claimId/review', async (req) => {
    const c = await kit.clanRequest(req);
    const b = z.object({ decision: z.enum(['APPROVE', 'REJECT']), reason: z.string().trim().min(1).max(2000) }).parse(req.body);
    const out = await db.tx(async q => {
      const { claim, person } = await loadClaim(c, (req.params as any).claimId, q, true);
      c.require('claim.review', person.branch_id);
      if (claim.status !== 'PROPOSED') throw new HttpError(409, 'illegal_transition', `${claim.status} cannot be reviewed`);
      if (b.decision === 'APPROVE') {
        await approve(q, c, claim, person, b.reason);
        return { ...claim, status: 'OFFICIAL' };
      }
      await q.query("UPDATE claims SET status='REJECTED', updated_at=$2 WHERE id=$1", [claim.id, kit.now()]);
      await q.query("INSERT INTO claim_reviews (claim_id, reviewer_id, decision, reason) VALUES ($1,$2,'REJECT',$3)", [claim.id, c.acct.id, b.reason]);
      await kit.audit(q, c.clanId, c.acct.id, 'claim.reject', 'claim', claim.id, null, { field: claim.field }, b.reason);
      return { ...claim, status: 'REJECTED' };
    });
    return claimDto(out);
  });

  app.post('/clans/:clanId/claims/:claimId/evidence', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const b = z.object({ sourceId: uuid, note: z.string().max(2000).default('') }).parse(req.body);
    await db.tx(async q => {
      const { claim, person } = await loadClaim(c, (req.params as any).claimId, q);
      // Authors may document their own drafts and proposals; changing the support of an official or
      // historical claim is a review decision.
      if (claim.author_id !== c.acct.id || !['PERSONAL', 'PROPOSED'].includes(claim.status)) c.require('claim.review', person.branch_id);
      const src = await q.query('SELECT 1 FROM sources WHERE id=$1 AND clan_id=$2', [b.sourceId, c.clanId]);
      if (!src.rows[0]) throw new HttpError(422, 'unknown_source');
      await q.query('INSERT INTO claim_evidence (claim_id, source_id, note, added_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [claim.id, b.sourceId, b.note, c.acct.id]);
      if (SHARED_CLAIM_STATUS.has(claim.status)) await kit.audit(q, c.clanId, c.acct.id, 'claim.evidence_add', 'claim', claim.id, null, b);
    });
    return reply.status(204).send();
  });

  app.get('/clans/:clanId/review-queue', async (req) => {
    const c = await kit.clanRequest(req);
    // Filter by review scope in SQL (before LIMIT) so other branches' proposals cannot crowd out one's own.
    const clanWide = c.can('claim.review', null);
    const reviewBranches = clanWide ? c.ctx.branchIds : c.ctx.branchIds.filter(b => c.can('claim.review', b));
    const r = await db.query<any>(
      `SELECT cl.*, p.full_name, p.branch_id FROM claims cl JOIN persons p ON p.id = cl.person_id
       WHERE cl.clan_id = $1 AND cl.status = 'PROPOSED'
         AND (($2::boolean AND p.branch_id IS NULL) OR p.branch_id = ANY($3::uuid[]))
       ORDER BY cl.created_at LIMIT 500`, [c.clanId, clanWide, reviewBranches]);
    return r.rows.map(x => ({ ...claimDto(x), personName: x.full_name }));
  });
}
