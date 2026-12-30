import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ImportCommitBody, ImportUploadQuery } from '@fh/contracts';
import { HttpError, type ClanReq, type Kit } from '../kit.js';
import type { Queryable } from '../db.js';
import { GedcomError } from '../gedcom/parse.js';
import { analyse, commitImport, matchExisting, sha256, type Decision } from '../gedcom/import.js';

export const MAX_GEDCOM_BYTES = 20 * 1024 * 1024;

/** GEDCOM import: preview first, then commit with mapping decisions (docs/domain/gedcom-import.md). */
export async function registerImports(app: FastifyInstance, kit: Kit) {
  const { db } = kit;
  const uuid = z.uuid();

  /** Pass the transaction when called inside one (PGlite has a single connection: using `db` there would deadlock). */
  async function existingCandidates(c: ClanReq, q: Queryable = db) {
    // Shared persons visible to the importer, with the official birth year if any.
    const r = await q.query<any>(
      `SELECT p.id, p.full_name, (SELECT (cl.value->'date'->>'year')::int FROM claims cl
         WHERE cl.person_id = p.id AND cl.field = 'BIRTH_DATE' AND cl.status = 'OFFICIAL') AS birth_year
       FROM persons p WHERE ${kit.VISIBLE('p')} AND p.state IN ('SHARED','PROPOSED','APPROVED','OFFICIAL')`, kit.visParams(c));
    return r.rows;
  }

  const view = (b: any) => ({
    id: b.id, status: b.status, filename: b.filename, branchId: b.branch_id, createdAt: b.created_at, committedAt: b.committed_at,
    report: b.report, result: b.result,
  });

  app.post('/clans/:clanId/imports', {
    bodyLimit: MAX_GEDCOM_BYTES,
    onRequest: async (req) => { await kit.authenticate(req); },
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const c = await kit.clanRequest(req);
    const qs = ImportUploadQuery.parse(req.query);
    c.checkBranch(qs.branchId ?? null);
    c.require('person.edit', qs.branchId ?? null);
    const body = req.body;
    if (!Buffer.isBuffer(body) || !body.length) throw new HttpError(400, 'empty_upload');
    let a: ReturnType<typeof analyse>;
    try { a = analyse(body); }
    catch (e) { if (e instanceof GedcomError) throw new HttpError(422, `gedcom_${e.code}`, e.message); throw e; }
    const matches = matchExisting(a, await existingCandidates(c));
    const report = {
      gedcomVersion: a.file.version, encoding: a.file.encoding,
      counts: {
        persons: a.file.persons.length, families: a.file.families.length,
        parentChild: a.edges.filter(e => e.kind === 'PARENT_CHILD').length, spouses: a.edges.filter(e => e.kind === 'SPOUSE').length,
        errors: a.issues.filter(i => i.severity === 'error').length, warnings: a.issues.filter(i => i.severity === 'warning').length,
      },
      issues: a.issues.slice(0, 500), ignoredTags: a.file.ignoredTags, inFileDuplicates: a.inFileDuplicates.slice(0, 500), matches: matches.slice(0, 2000),
      persons: a.file.persons.slice(0, 500).map(p => ({
        xref: p.xref, fullName: p.fullName, sex: p.sex, birth: p.birth?.dateText ?? null, death: p.death?.dateText ?? null,
      })),
    };
    const parsed = { persons: a.file.persons, edges: a.edges };
    const r = await db.query<any>(
      `INSERT INTO import_batches (clan_id, branch_id, created_by, filename, sha256, parsed, report, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [c.clanId, qs.branchId ?? null, c.acct.id, qs.filename.replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 255), sha256(body), JSON.stringify(parsed), JSON.stringify(report), kit.now()]);
    return reply.status(201).send(view(r.rows[0]));
  });

  async function load(c: ClanReq, id: string) {
    if (!uuid.safeParse(id).success) throw new HttpError(404, 'not_found');
    const r = await db.query<any>('SELECT * FROM import_batches WHERE id=$1 AND clan_id=$2', [id, c.clanId]);
    // Batches are visible to their creator only (they may contain people the creator has not shared yet).
    if (!r.rows[0] || r.rows[0].created_by !== c.acct.id) throw new HttpError(404, 'not_found');
    return r.rows[0];
  }

  app.get('/clans/:clanId/imports', async (req) => {
    const c = await kit.clanRequest(req);
    const r = await db.query<any>('SELECT id, status, filename, branch_id, created_at, committed_at, result, report FROM import_batches WHERE clan_id=$1 AND created_by=$2 ORDER BY created_at DESC LIMIT 50', [c.clanId, c.acct.id]);
    return r.rows.map(b => ({ ...view(b), report: { counts: b.report.counts } }));
  });

  app.get('/clans/:clanId/imports/:id', async (req) => {
    const c = await kit.clanRequest(req);
    return view(await load(c, (req.params as any).id));
  });

  app.post('/clans/:clanId/imports/:id/discard', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const b = await load(c, (req.params as any).id);
    if (b.status !== 'PREVIEW') throw new HttpError(409, 'illegal_transition');
    await db.query("UPDATE import_batches SET status='DISCARDED', parsed='{}'::jsonb WHERE id=$1", [b.id]);
    return reply.status(204).send();
  });

  app.post('/clans/:clanId/imports/:id/commit', async (req) => {
    const c = await kit.clanRequest(req);
    const body = ImportCommitBody.parse(req.body ?? {});
    const out = await db.tx(async q => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [c.clanId]); // same lock as relationship writes
      const r = await q.query<any>('SELECT * FROM import_batches WHERE id=$1 AND clan_id=$2 FOR UPDATE', [(req.params as any).id, c.clanId]);
      const b = r.rows[0];
      if (!b || b.created_by !== c.acct.id) throw new HttpError(404, 'not_found');
      if (b.status !== 'PREVIEW') throw new HttpError(409, 'illegal_transition', 'This import was already committed or discarded');
      c.require('person.edit', b.branch_id); // re-check: authority may have changed since the upload
      const allowed = new Set((await existingCandidates(c, q)).map(x => x.id as string));
      let result;
      try {
        result = await commitImport(q, {
          clanId: c.clanId, branchId: b.branch_id, actor: c.acct.id, batchId: b.id, filename: b.filename, sha256: b.sha256,
          analysis: b.parsed, decisions: body.decisions as Record<string, Decision>, allowedMergeTargets: allowed, now: kit.now(),
        });
      } catch (e: any) {
        if (e?.code === 'invalid_merge_target') throw new HttpError(422, 'invalid_merge_target', `Cannot merge ${e.xref} into that person`);
        throw e;
      }
      await q.query("UPDATE import_batches SET status='COMMITTED', committed_at=$2, result=$3, parsed='{}'::jsonb WHERE id=$1", [b.id, kit.now(), JSON.stringify(result)]);
      await kit.audit(q, c.clanId, c.acct.id, 'import.commit', 'import', b.id, null, { filename: b.filename, sha256: b.sha256, ...result });
      return { ...view({ ...b, status: 'COMMITTED', committed_at: kit.now(), result }) };
    });
    return out;
  });
}
