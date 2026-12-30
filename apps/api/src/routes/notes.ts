import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, SHARED_STATES, type Kit } from '../kit.js';

/**
 * Personal workspace notes. PRIVATE notes are returned only to their owner, by every query.
 * SHARED notes on a person are visible to those who can see the person (discussion, not official data).
 */
export async function registerNotes(app: FastifyInstance, kit: Kit) {
  const { db } = kit;
  const uuid = z.uuid();
  const dto = (n: any) => ({ id: n.id, personId: n.person_id, visibility: n.visibility, body: n.body, ownerId: n.owner_id, createdAt: n.created_at, updatedAt: n.updated_at });

  app.get('/clans/:clanId/notes', async (req) => {
    const c = await kit.clanRequest(req);
    const r = await db.query<any>('SELECT * FROM notes WHERE clan_id=$1 AND owner_id=$2 ORDER BY updated_at DESC LIMIT 1000', [c.clanId, c.acct.id]);
    return r.rows.map(dto);
  });

  app.get('/clans/:clanId/persons/:personId/notes', async (req) => {
    const c = await kit.clanRequest(req);
    const p = await kit.visiblePerson(c, (req.params as any).personId);
    const r = await db.query<any>(
      `SELECT n.*, a.display_name FROM notes n JOIN accounts a ON a.id = n.owner_id
       WHERE n.clan_id=$1 AND n.person_id=$2 AND (n.owner_id=$3 OR n.visibility='SHARED') ORDER BY n.created_at`, [c.clanId, p.id, c.acct.id]);
    return r.rows.map(n => ({ ...dto(n), ownerName: n.display_name }));
  });

  app.post('/clans/:clanId/notes', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const b = z.object({ body: z.string().trim().min(1).max(20000), personId: uuid.nullish(), visibility: z.enum(['PRIVATE', 'SHARED']).default('PRIVATE') }).parse(req.body);
    if (b.visibility === 'SHARED' && !b.personId) throw new HttpError(422, 'shared_note_requires_person');
    if (b.personId) {
      const p = await kit.visiblePerson(c, b.personId);
      if (b.visibility === 'SHARED') {
        if (!SHARED_STATES.includes(p.state)) throw new HttpError(422, 'person_is_private');
        c.require('claim.submit', p.branch_id);
      }
    }
    const r = await db.query<any>('INSERT INTO notes (owner_id, clan_id, person_id, visibility, body, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$6) RETURNING *',
      [c.acct.id, c.clanId, b.personId ?? null, b.visibility, b.body, kit.now()]);
    return reply.status(201).send(dto(r.rows[0]));
  });

  async function own(req: any) {
    const c = await kit.clanRequest(req);
    const id = uuid.safeParse(req.params.id);
    if (!id.success) throw new HttpError(404, 'not_found');
    const r = await db.query<any>('SELECT * FROM notes WHERE id=$1 AND clan_id=$2 AND owner_id=$3', [id.data, c.clanId, c.acct.id]);
    if (!r.rows[0]) throw new HttpError(404, 'not_found');
    return { c, note: r.rows[0] };
  }

  app.patch('/clans/:clanId/notes/:id', async (req) => {
    const { note } = await own(req);
    const b = z.object({ body: z.string().trim().min(1).max(20000) }).parse(req.body);
    const r = await db.query<any>('UPDATE notes SET body=$2, updated_at=$3 WHERE id=$1 RETURNING *', [note.id, b.body, kit.now()]);
    return dto(r.rows[0]);
  });

  // Owners may permanently delete their own notes (personal data, not clan records).
  app.delete('/clans/:clanId/notes/:id', async (req, reply) => {
    const { note } = await own(req);
    await db.query('DELETE FROM notes WHERE id=$1', [note.id]);
    return reply.status(204).send();
  });
}
