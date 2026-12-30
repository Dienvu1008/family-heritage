import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { HttpError, SHARED_STATES, type ClanReq, type Kit } from '../kit.js';
import type { Queryable } from '../db.js';
import { historicalDate, parseDate } from './claims.js';

/**
 * Location privacy (INV-PR-4):
 *  - exact coordinates and access instructions only for holders of grave.read_exact in the grave's
 *    branch, or when the grave is explicitly marked MEMBERS;
 *  - RESTRICTED (default): other readers get coordinates rounded to 0.01° (about 1 km);
 *  - HIDDEN: other readers get no coordinates.
 */
export function presentLocation(g: any, exact: boolean) {
  if (g.latitude == null) return { location: null, accessInstructions: exact ? g.access_instructions : null };
  if (exact || g.location_visibility === 'MEMBERS') {
    return {
      location: { latitude: g.latitude, longitude: g.longitude, accuracyM: g.accuracy_m, precision: 'EXACT' as const,
        directionsUrl: `https://www.openstreetmap.org/directions?to=${g.latitude}%2C${g.longitude}` },
      accessInstructions: g.access_instructions,
    };
  }
  if (g.location_visibility === 'HIDDEN') return { location: null, accessInstructions: null };
  const round = (x: number) => Math.round(x * 100) / 100;
  return {
    location: { latitude: round(g.latitude), longitude: round(g.longitude), accuracyM: Math.max(g.accuracy_m ?? 0, 1500), precision: 'APPROXIMATE' as const, directionsUrl: null },
    accessInstructions: null,
  };
}

export async function registerGraves(app: FastifyInstance, kit: Kit) {
  const { db } = kit;
  const uuid = z.uuid();
  const fields = {
    cemetery: z.string().max(300), address: z.string().max(500),
    latitude: z.number().min(-90).max(90).nullable(), longitude: z.number().min(-180).max(180).nullable(),
    accuracyM: z.number().int().min(0).max(100000).nullable(),
    locationVisibility: z.enum(['HIDDEN', 'RESTRICTED', 'MEMBERS']),
    accessInstructions: z.string().max(5000), description: z.string().max(10000),
  };

  const canSeeBranch = (c: ClanReq, b: string | null) => b === null || c.readAll || c.readBranches.includes(b);

  async function graveDto(c: ClanReq, g: any, q: Queryable = db) {
    const persons = await q.query<any>(
      `SELECT p.id, p.full_name FROM grave_persons gp JOIN persons p ON p.id = gp.person_id WHERE gp.grave_id = $5 AND ${kit.VISIBLE('p')}`,
      [...kit.visParams(c), g.id]);
    const exact = c.can('grave.read_exact', g.branch_id);
    return {
      id: g.id, branchId: g.branch_id, cemetery: g.cemetery, address: exact || g.location_visibility === 'MEMBERS' ? g.address : '',
      description: g.description, status: g.status, relocatedTo: g.relocated_to, locationVisibility: g.location_visibility,
      persons: persons.rows.map(p => ({ id: p.id, fullName: p.full_name })), canEdit: c.can('person.edit', g.branch_id),
      ...presentLocation(g, exact),
    };
  }

  async function loadGrave(c: ClanReq, id: string, q: Queryable = db) {
    if (!uuid.safeParse(id).success) throw new HttpError(404, 'not_found');
    const r = await q.query<any>('SELECT * FROM graves WHERE id=$1 AND clan_id=$2', [id, c.clanId]);
    if (!r.rows[0] || !canSeeBranch(c, r.rows[0].branch_id)) throw new HttpError(404, 'not_found');
    return r.rows[0];
  }

  async function linkPersons(q: Queryable, c: ClanReq, graveId: string, personIds: string[]) {
    for (const pid of personIds) {
      const p = await kit.visiblePerson(c, pid, q);
      if (!SHARED_STATES.includes(p.state)) throw new HttpError(422, 'person_is_private');
      await q.query('INSERT INTO grave_persons (grave_id, person_id, clan_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [graveId, pid, c.clanId]);
    }
  }

  app.post('/clans/:clanId/graves', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const b = z.object({
      branchId: uuid.nullable().default(null), cemetery: fields.cemetery.default(''), address: fields.address.default(''),
      latitude: fields.latitude.default(null), longitude: fields.longitude.default(null), accuracyM: fields.accuracyM.default(null),
      locationVisibility: fields.locationVisibility.default('RESTRICTED'), accessInstructions: fields.accessInstructions.default(''),
      description: fields.description.default(''), personIds: z.array(uuid).max(50).default([]),
    }).parse(req.body);
    if ((b.latitude === null) !== (b.longitude === null)) throw new HttpError(422, 'incomplete_coordinates');
    c.checkBranch(b.branchId);
    c.require('person.edit', b.branchId);
    const out = await db.tx(async q => {
      const r = await q.query<any>(
        `INSERT INTO graves (clan_id, branch_id, cemetery, address, latitude, longitude, accuracy_m, location_visibility, access_instructions, description, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [c.clanId, b.branchId, b.cemetery, b.address, b.latitude, b.longitude, b.accuracyM, b.locationVisibility, b.accessInstructions, b.description, c.acct.id]);
      await linkPersons(q, c, r.rows[0].id, b.personIds);
      // Coordinates are not copied into the audit trail (audit readers may lack grave.read_exact).
      await kit.audit(q, c.clanId, c.acct.id, 'grave.create', 'grave', r.rows[0].id, null, { cemetery: b.cemetery, personIds: b.personIds, hasLocation: b.latitude !== null });
      return graveDto(c, r.rows[0], q);
    });
    return reply.status(201).send(out);
  });

  app.patch('/clans/:clanId/graves/:id', async (req) => {
    const c = await kit.clanRequest(req);
    const b = z.object({
      cemetery: fields.cemetery, address: fields.address, latitude: fields.latitude, longitude: fields.longitude, accuracyM: fields.accuracyM,
      locationVisibility: fields.locationVisibility, accessInstructions: fields.accessInstructions, description: fields.description,
      addPersonIds: z.array(uuid).max(50), reason: z.string().max(1000),
    }).partial().parse(req.body);
    return db.tx(async q => {
      const g = await loadGrave(c, (req.params as any).id, q);
      c.require('person.edit', g.branch_id);
      const next = {
        cemetery: b.cemetery ?? g.cemetery, address: b.address ?? g.address,
        latitude: b.latitude !== undefined ? b.latitude : g.latitude, longitude: b.longitude !== undefined ? b.longitude : g.longitude,
        accuracy_m: b.accuracyM !== undefined ? b.accuracyM : g.accuracy_m, location_visibility: b.locationVisibility ?? g.location_visibility,
        access_instructions: b.accessInstructions ?? g.access_instructions, description: b.description ?? g.description,
      };
      if ((next.latitude === null) !== (next.longitude === null)) throw new HttpError(422, 'incomplete_coordinates');
      const r = await q.query<any>(
        `UPDATE graves SET cemetery=$2, address=$3, latitude=$4, longitude=$5, accuracy_m=$6, location_visibility=$7, access_instructions=$8, description=$9
         WHERE id=$1 RETURNING *`,
        [g.id, next.cemetery, next.address, next.latitude, next.longitude, next.accuracy_m, next.location_visibility, next.access_instructions, next.description]);
      if (b.addPersonIds) await linkPersons(q, c, g.id, b.addPersonIds);
      // Previous location retained in the grave history (visible only to exact readers), not in the shared audit log.
      if (b.latitude !== undefined && g.latitude !== null && (g.latitude !== next.latitude || g.longitude !== next.longitude)) {
        await q.query(`INSERT INTO grave_events (clan_id, grave_id, kind, note, created_by) VALUES ($1,$2,'LOCATION_CHANGE',$3,$4)`,
          [c.clanId, g.id, `Toạ độ cũ: ${g.latitude}, ${g.longitude}`, c.acct.id]);
      }
      await kit.audit(q, c.clanId, c.acct.id, 'grave.update', 'grave', g.id, { cemetery: g.cemetery, locationVisibility: g.location_visibility },
        { cemetery: next.cemetery, locationVisibility: next.location_visibility, locationChanged: b.latitude !== undefined }, b.reason);
      return graveDto(c, r.rows[0], q);
    });
  });

  app.post('/clans/:clanId/graves/:id/events', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const b = z.object({
      kind: z.enum(['BURIAL', 'REBURIAL', 'RELOCATION', 'RESTORATION', 'OTHER']), eventDate: historicalDate.nullish(),
      note: z.string().max(5000).default(''), relocatedTo: uuid.nullish(),
    }).parse(req.body);
    const date = b.eventDate ? parseDate(b.eventDate) : null;
    await db.tx(async q => {
      const g = await loadGrave(c, (req.params as any).id, q);
      c.require('person.edit', g.branch_id);
      if (b.relocatedTo) {
        if (b.kind !== 'RELOCATION' && b.kind !== 'REBURIAL') throw new HttpError(422, 'relocation_target_requires_relocation');
        if (b.relocatedTo === g.id) throw new HttpError(422, 'self_relocation');
        await loadGrave(c, b.relocatedTo, q);
        await q.query("UPDATE graves SET status='RELOCATED', relocated_to=$2 WHERE id=$1", [g.id, b.relocatedTo]);
      }
      await q.query('INSERT INTO grave_events (clan_id, grave_id, kind, event_date, note, created_by) VALUES ($1,$2,$3,$4,$5,$6)',
        [c.clanId, g.id, b.kind, date ? JSON.stringify(date) : null, b.note, c.acct.id]);
      await kit.audit(q, c.clanId, c.acct.id, 'grave.event', 'grave', g.id, null, { kind: b.kind, relocatedTo: b.relocatedTo ?? null });
    });
    return reply.status(204).send();
  });

  app.get('/clans/:clanId/graves', async (req) => {
    const c = await kit.clanRequest(req);
    const r = await db.query<any>('SELECT * FROM graves WHERE clan_id=$1 AND (branch_id IS NULL OR $2::boolean OR branch_id = ANY($3::uuid[])) ORDER BY cemetery LIMIT 2000',
      [c.clanId, c.readAll, c.readBranches]);
    return Promise.all(r.rows.map(g => graveDto(c, g)));
  });

  app.get('/clans/:clanId/graves/:id', async (req) => {
    const c = await kit.clanRequest(req);
    const g = await loadGrave(c, (req.params as any).id);
    const ev = await db.query<any>('SELECT kind, event_date, note, created_at FROM grave_events WHERE grave_id=$1 ORDER BY id', [g.id]);
    const exact = c.can('grave.read_exact', g.branch_id);
    return {
      ...(await graveDto(c, g)),
      events: ev.rows.map(e => ({ kind: e.kind, eventDate: e.event_date, note: exact || e.kind !== 'LOCATION_CHANGE' ? e.note : '', createdAt: e.created_at })),
    };
  });

  app.get('/clans/:clanId/persons/:personId/graves', async (req) => {
    const c = await kit.clanRequest(req);
    const p = await kit.visiblePerson(c, (req.params as any).personId);
    const r = await db.query<any>('SELECT g.* FROM graves g JOIN grave_persons gp ON gp.grave_id = g.id WHERE gp.person_id=$1 AND g.clan_id=$2', [p.id, c.clanId]);
    return Promise.all(r.rows.filter(g => canSeeBranch(c, g.branch_id)).map(g => graveDto(c, g)));
  });
}

