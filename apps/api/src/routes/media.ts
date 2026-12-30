import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { HttpError, SHARED_STATES, type ClanReq, type Kit } from '../kit.js';
import { sniff } from '../storage.js';

/**
 * Media archive. Binary content goes to object storage (Storage); the database keeps metadata only.
 * Uploads are raw bodies (application/octet-stream) with metadata in the query string.
 * Type is detected from content, never trusted from the client. Downloads are authorised per request
 * and served with nosniff + sandbox CSP so a file can never execute in the app's origin.
 *
 * Extension point (AI/OCR): a processor may read SHARED media and create claims with origin='AI'
 * in PROPOSED status. They then go through normal human review (AI proposes, humans decide).
 */
export async function registerMedia(app: FastifyInstance, kit: Kit) {
  const { db } = kit;
  const uuid = z.uuid();

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: kit.maxUploadBytes }, (_req, body, done) => done(null, body));

  const dto = (m: any) => ({
    id: m.id, kind: m.kind, mime: m.mime, sizeBytes: Number(m.size_bytes), title: m.title, description: m.description,
    originalName: m.original_name, personId: m.person_id, branchId: m.branch_id, visibility: m.visibility, ownerId: m.owner_id,
    createdAt: m.created_at, contentUrl: `/clans/${m.clan_id}/media/${m.id}/content`,
  });

  const canRead = (c: ClanReq, m: any) =>
    m.deleted_at === null && (m.visibility === 'PERSONAL'
      ? m.owner_id === c.acct.id
      // Shared media follows branch scope even for the uploader (no lingering owner access).
      : c.can('media.read', m.branch_id));

  async function load(c: ClanReq, id: string) {
    if (!uuid.safeParse(id).success) throw new HttpError(404, 'not_found');
    const r = await db.query<any>('SELECT * FROM media WHERE id=$1 AND clan_id=$2', [id, c.clanId]);
    const m = r.rows[0];
    if (!m || !canRead(c, m)) throw new HttpError(404, 'not_found');
    // Media attached to a person is only readable if that person is visible too.
    if (m.person_id) await kit.visiblePerson(c, m.person_id);
    return m;
  }

  app.post('/clans/:clanId/media', {
    bodyLimit: kit.maxUploadBytes,
    // Authenticate before the (large) body is read, and limit upload rate per client.
    onRequest: async (req) => { await kit.authenticate(req); },
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const c = await kit.clanRequest(req);
    const qs = z.object({
      title: z.string().max(300).default(''), description: z.string().max(5000).default(''), filename: z.string().max(255).default(''),
      personId: uuid.optional(), branchId: uuid.optional(), visibility: z.enum(['PERSONAL', 'SHARED']).default('SHARED'),
    }).parse(req.query);
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) throw new HttpError(400, 'empty_upload', 'Send the file as application/octet-stream');
    const type = sniff(body);
    if (!type) throw new HttpError(415, 'unsupported_media_type', 'Allowed: JPEG, PNG, GIF, WebP, HEIC, PDF, MP3, M4A, OGG, WAV, MP4, WebM');
    let branchId = qs.branchId ?? null;
    if (qs.personId) {
      const p = await kit.visiblePerson(c, qs.personId);
      if (qs.visibility === 'SHARED' && !SHARED_STATES.includes(p.state)) throw new HttpError(422, 'person_is_private');
      branchId = p.branch_id;
    }
    c.checkBranch(branchId);
    if (qs.visibility === 'SHARED') c.require('media.upload', branchId);
    const key = await kit.storage.put(body);
    const sha = createHash('sha256').update(body).digest('hex');
    const name = qs.filename.replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 255);
    const out = await db.tx(async q => {
      const r = await q.query<any>(
        `INSERT INTO media (clan_id, branch_id, owner_id, visibility, kind, mime, size_bytes, sha256, storage_key, original_name, title, description, person_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [c.clanId, branchId, c.acct.id, qs.visibility, type.kind, type.mime, body.length, sha, key, name, qs.title, qs.description, qs.personId ?? null]);
      if (qs.visibility === 'SHARED') {
        await kit.audit(q, c.clanId, c.acct.id, 'media.upload', 'media', r.rows[0].id, null, { kind: type.kind, title: qs.title, sizeBytes: body.length, sha256: sha });
      }
      return r.rows[0];
    });
    return reply.status(201).send(dto(out));
  });

  app.get('/clans/:clanId/media', async (req) => {
    const c = await kit.clanRequest(req);
    const qs = z.object({ personId: uuid.optional() }).parse(req.query);
    if (qs.personId) await kit.visiblePerson(c, qs.personId);
    const r = await db.query<any>(
      `SELECT m.* FROM media m LEFT JOIN persons p ON p.id = m.person_id
       WHERE m.clan_id = $1 AND m.deleted_at IS NULL AND ($5::uuid IS NULL OR m.person_id = $5)
         AND (m.person_id IS NULL OR ${kit.VISIBLE('p')})
       ORDER BY m.created_at DESC LIMIT 500`, [...kit.visParams(c), qs.personId ?? null]);
    return r.rows.filter(m => canRead(c, m)).map(dto);
  });

  app.get('/clans/:clanId/media/:id/content', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const m = await load(c, (req.params as any).id);
    const data = await kit.storage.get(m.storage_key);
    const inline = m.kind === 'IMAGE' || m.kind === 'AUDIO' || m.kind === 'VIDEO';
    const safeName = encodeURIComponent(m.original_name || `${m.id}`);
    return reply
      .header('Content-Type', m.mime)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${safeName}`)
      .send(data);
  });

  app.delete('/clans/:clanId/media/:id', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const m = await load(c, (req.params as any).id);
    if (m.visibility === 'SHARED' && m.owner_id !== c.acct.id) c.require('person.edit', m.branch_id);
    if (m.visibility === 'PERSONAL' && m.owner_id !== c.acct.id) throw new HttpError(404, 'not_found');
    await db.tx(async q => {
      // Soft delete: metadata and blob are kept for backup/retention; the file is no longer served.
      await q.query('UPDATE media SET deleted_at=$2 WHERE id=$1', [m.id, kit.now()]);
      if (m.visibility === 'SHARED') await kit.audit(q, c.clanId, c.acct.id, 'media.delete', 'media', m.id, { title: m.title }, null);
    });
    return reply.status(204).send();
  });
}
