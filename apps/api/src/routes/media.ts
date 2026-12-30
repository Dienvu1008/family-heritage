import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { MediaListQuery, UploadMediaQuery } from '@fh/contracts';
import { HttpError, SHARED_STATES, type ClanReq, type Kit } from '../kit.js';
import { sniff } from '../storage.js';
import { ImageRejectedError, makeDerivatives } from '../images.js';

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

/** Storage outages become 503 storage_unavailable; a missing object is a 404. */
  const storageCall = async <T>(fn: () => Promise<T>) => {
    try { return await fn(); }
    catch (e: any) { if (e?.message === 'not found') throw new HttpError(404, 'not_found'); throw new HttpError(503, 'storage_unavailable', 'File storage is temporarily unavailable'); }
  };

  const dto = (m: any) => ({
    id: m.id, kind: m.kind, mime: m.mime, sizeBytes: Number(m.size_bytes), title: m.title, description: m.description,
    originalName: m.original_name, personId: m.person_id, branchId: m.branch_id, visibility: m.visibility, ownerId: m.owner_id,
    createdAt: m.created_at, contentUrl: `/clans/${m.clan_id}/media/${m.id}/content`,
    thumbnailUrl: m.thumb_key ? `/clans/${m.clan_id}/media/${m.id}/content?variant=thumb` : null,
    width: m.width, height: m.height, hadMetadata: m.had_metadata,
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
    const qs = UploadMediaQuery.parse(req.query);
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
    // Quota per clan (all non-purged objects, including soft-deleted ones still in retention).
    const used = await db.query<any>(`SELECT coalesce(sum(m.size_bytes),0)::bigint AS used, c.storage_quota_bytes AS quota
      FROM clans c LEFT JOIN media m ON m.clan_id = c.id AND m.purged_at IS NULL WHERE c.id=$1 GROUP BY c.storage_quota_bytes`, [c.clanId]);
    const quota = used.rows[0].quota != null ? Number(used.rows[0].quota) : kit.defaultClanQuotaBytes;
    if (Number(used.rows[0].used) + body.length > quota) throw new HttpError(413, 'storage_quota_exceeded', 'The clan has used its storage quota');
    let deriv: Awaited<ReturnType<typeof makeDerivatives>> = null;
    try { deriv = await makeDerivatives(body, type.mime); }
    catch (e) { if (e instanceof ImageRejectedError) throw new HttpError(415, 'unsupported_media_type', e.message); throw e; }
    const keys: string[] = [];
    const put = async (data: Buffer, contentType: string, suffix = '') => { const k = await storageCall(() => kit.storage.put(data, { contentType, suffix })); keys.push(k); return k; };
    const sha = createHash('sha256').update(body).digest('hex');
    const name = qs.filename.replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 255);
    let out: any;
    try {
      const key = await put(body, type.mime);
      const displayKey = deriv ? await put(deriv.display, deriv.displayMime, '.display') : null;
      const thumbKey = deriv ? await put(deriv.thumb, 'image/webp', '.thumb') : null;
      out = await db.tx(async q => {
        const r = await q.query<any>(
          `INSERT INTO media (clan_id, branch_id, owner_id, visibility, kind, mime, size_bytes, sha256, storage_key, original_name, title, description, person_id,
             display_key, thumb_key, width, height, had_metadata)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
          [c.clanId, branchId, c.acct.id, qs.visibility, type.kind, type.mime, body.length, sha, key, name, qs.title, qs.description, qs.personId ?? null,
           displayKey, thumbKey, deriv?.width ?? null, deriv?.height ?? null, deriv?.hadMetadata ?? false]);
        if (qs.visibility === 'SHARED') {
          await kit.audit(q, c.clanId, c.acct.id, 'media.upload', 'media', r.rows[0].id, null, { kind: type.kind, title: qs.title, sizeBytes: body.length, sha256: sha });
        }
        return r.rows[0];
      });
    } catch (e) {
      // No orphaned objects when the database write (or a later put) fails.
      for (const k of keys) await kit.storage.delete(k).catch(() => undefined);
      throw e;
    }
    return reply.status(201).send(dto(out));
  });

  app.get('/clans/:clanId/media', async (req) => {
    const c = await kit.clanRequest(req);
    const qs = MediaListQuery.parse(req.query);
    if (qs.personId) await kit.visiblePerson(c, qs.personId);
    const r = await db.query<any>(
      `SELECT m.* FROM media m LEFT JOIN persons p ON p.id = m.person_id
       WHERE m.clan_id = $1 AND m.deleted_at IS NULL AND ($5::uuid IS NULL OR m.person_id = $5)
         AND (m.person_id IS NULL OR ${kit.VISIBLE('p')})
       ORDER BY m.created_at DESC LIMIT 500`, [...kit.visParams(c), qs.personId ?? null]);
    return r.rows.filter(m => canRead(c, m)).map(dto);
  });

  /**
   * variant=display (default): metadata-free copy for images that have one, else the original.
   * variant=thumb: small WebP preview (404 if none).
   * variant=original: untouched upload, only for the owner and editors of the branch.
   */
  app.get('/clans/:clanId/media/:id/content', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const m = await load(c, (req.params as any).id);
    const { variant } = z.object({ variant: z.enum(['display', 'thumb', 'original']).default('display') }).parse(req.query);
    let key = m.display_key ?? m.storage_key, mime = m.display_key ? (m.mime === 'image/png' ? 'image/png' : 'image/jpeg') : m.mime;
    if (variant === 'thumb') {
      if (!m.thumb_key) throw new HttpError(404, 'not_found');
      key = m.thumb_key; mime = 'image/webp';
    } else if (variant === 'original') {
      const mayOriginal = m.owner_id === c.acct.id || (m.visibility === 'SHARED' && c.can('person.edit', m.branch_id));
      if (!mayOriginal) throw new HttpError(403, 'forbidden', 'Original files are available to the uploader and editors');
      key = m.storage_key; mime = m.mime;
    }
    const data = await storageCall(() => kit.storage.get(key));
    const inline = m.kind === 'IMAGE' || m.kind === 'AUDIO' || m.kind === 'VIDEO';
    const safeName = encodeURIComponent(m.original_name || `${m.id}`);
    return reply
      .header('Content-Type', mime)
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
