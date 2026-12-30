import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  authorizeWith, memorialFromDeath, upcomingMemorials, jdFromDate, VIETNAM_UTC_OFFSET,
  type HistoricalDate, type MemorialPolicy, type SolarDate,
} from '@fh/core';
import { HttpError, SHARED_STATES, type ClanReq, type Kit } from '../kit.js';
import type { Db } from '../db.js';

/** Calendar date in Vietnam for an instant (memorials are observed on local dates). */
export function localDate(now: Date, tzHours = VIETNAM_UTC_OFFSET): SolarDate {
  const t = new Date(now.getTime() + tzHours * 3600_000);
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate() };
}
const iso = (d: SolarDate) => `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
const jd = (d: SolarDate) => jdFromDate(d.day, d.month, d.year);

const memorialDto = (m: any) => ({
  id: m.id, personId: m.person_id, lunarMonth: m.lunar_month, lunarDay: m.lunar_day, lunarLeap: m.lunar_leap,
  leapPolicy: m.leap_policy, day30Policy: m.day30_policy, derivedFromClaim: m.derived_from_claim, note: m.note,
});
const policyOf = (m: any): MemorialPolicy => ({ leapMonth: m.leap_policy, day30In29DayMonth: m.day30_policy });

function occurrences(m: any, from: SolarDate, count: number) {
  return upcomingMemorials({ month: m.lunar_month, day: m.lunar_day, leap: m.lunar_leap }, from, count, policyOf(m))
    .map(o => ({ solarDate: iso(o.solar), lunar: o.lunar, adjustment: o.adjustment }));
}

type Visibility = Pick<ClanReq, 'clanId' | 'readAll' | 'readBranches'> & { acct: { id: string } };

/** Memorials of persons visible to the caller with an occurrence in [from, from+days]. */
export async function upcomingFor(kit: Kit, c: Visibility, from: SolarDate, days: number) {
  const r = await kit.db.query<any>(
    `SELECT m.*, p.full_name, p.branch_id FROM memorials m JOIN persons p ON p.id = m.person_id
     WHERE m.clan_id = $1 AND ${kit.VISIBLE('p')}`, kit.visParams(c as ClanReq));
  const end = jd(from) + days;
  const out: Array<{ memorialId: string; personId: string; personName: string; solarDate: string; lunar: unknown; adjustment: string; daysUntil: number }> = [];
  for (const m of r.rows) {
    for (const o of upcomingMemorials({ month: m.lunar_month, day: m.lunar_day, leap: m.lunar_leap }, from, 2, policyOf(m))) {
      const d = jd(o.solar);
      if (d <= end) out.push({ memorialId: m.id, personId: m.person_id, personName: m.full_name, solarDate: iso(o.solar), lunar: o.lunar, adjustment: o.adjustment, daysUntil: d - jd(from) });
    }
  }
  return out.sort((a, b) => a.daysUntil - b.daysUntil || a.personName.localeCompare(b.personName));
}

/** Reminder job: enqueue one email per subscriber/memorial/occurrence. Idempotent per day. */
export async function runMemorialReminders(kit: Kit, now = kit.now()): Promise<number> {
  const db: Db = kit.db;
  const today = localDate(now);
  const subs = await db.query<any>('SELECT s.*, a.email FROM reminder_subscriptions s JOIN accounts a ON a.id = s.account_id');
  let sent = 0;
  for (const s of subs.rows) {
    const ctx = await kit.loadCtx(db, s.clan_id);
    const mine = ctx.effective.filter(g => g.subjectId === s.account_id);
    if (!mine.length) continue; // access revoked: no reminders leak data
    const can = (b: string | null) => authorizeWith(ctx.effective, ctx.tree, s.account_id, 'person.read', { clanId: s.clan_id, branchId: b }).allowed;
    const readAll = can(null);
    const vis: Visibility = { clanId: s.clan_id, acct: { id: s.account_id }, readAll, readBranches: readAll ? ctx.branchIds : ctx.branchIds.filter(can) };
    for (const u of await upcomingFor(kit, vis, today, s.days_before)) {
      const ins = await db.query<any>('INSERT INTO reminder_deliveries (account_id, memorial_id, occurs_on) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1',
        [s.account_id, u.memorialId, u.solarDate]);
      if (!ins.rows.length) continue;
      const l = u.lunar as any;
      await kit.mailer.send(s.email, `Nhắc ngày giỗ: ${u.personName} (${u.solarDate})`,
        `Ngày giỗ ${u.personName}: ${l.day}/${l.month}${l.leap ? ' (nhuận)' : ''} âm lịch, tức ${u.solarDate} dương lịch (còn ${u.daysUntil} ngày).`);
      sent++;
    }
  }
  return sent;
}

export async function registerMemorials(app: FastifyInstance, kit: Kit) {
  const { db } = kit;

  app.put('/clans/:clanId/persons/:personId/memorial', async (req) => {
    const c = await kit.clanRequest(req);
    const b = z.discriminatedUnion('source', [
      z.object({
        source: z.literal('MANUAL'), lunarMonth: z.number().int().min(1).max(12), lunarDay: z.number().int().min(1).max(30), lunarLeap: z.boolean().default(false),
      }),
      z.object({ source: z.literal('DEATH_CLAIM') }),
    ]).and(z.object({
      leapPolicy: z.enum(['REGULAR_MONTH', 'LEAP_MONTH_IF_EXISTS_ELSE_REGULAR']).default('REGULAR_MONTH'),
      day30Policy: z.enum(['LAST_DAY_OF_MONTH', 'FIRST_DAY_OF_NEXT_MONTH']).default('LAST_DAY_OF_MONTH'),
      note: z.string().max(2000).default(''),
    })).parse(req.body);
    return db.tx(async q => {
      const p = await kit.visiblePerson(c, (req.params as any).personId, q);
      if (!SHARED_STATES.includes(p.state)) throw new HttpError(422, 'person_is_private');
      c.require('person.edit', p.branch_id);
      let month: number, day: number, leap: boolean, claimId: string | null = null;
      if (b.source === 'MANUAL') ({ lunarMonth: month, lunarDay: day, lunarLeap: leap } = b);
      else {
        const cl = await q.query<any>("SELECT id, value FROM claims WHERE person_id=$1 AND field='DEATH_DATE' AND status='OFFICIAL'", [p.id]);
        if (!cl.rows[0]) throw new HttpError(422, 'no_official_death_date');
        const m = memorialFromDeath(cl.rows[0].value.date as HistoricalDate);
        if (!m) throw new HttpError(422, 'death_date_not_exact', 'An exact death date is needed to derive the memorial day');
        ({ month, day, leap } = m);
        claimId = cl.rows[0].id;
      }
      const before = await q.query<any>('SELECT * FROM memorials WHERE person_id=$1', [p.id]);
      const r = await q.query<any>(
        `INSERT INTO memorials (clan_id, person_id, lunar_month, lunar_day, lunar_leap, leap_policy, day30_policy, derived_from_claim, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (person_id) DO UPDATE SET lunar_month=EXCLUDED.lunar_month, lunar_day=EXCLUDED.lunar_day, lunar_leap=EXCLUDED.lunar_leap,
           leap_policy=EXCLUDED.leap_policy, day30_policy=EXCLUDED.day30_policy, derived_from_claim=EXCLUDED.derived_from_claim, note=EXCLUDED.note
         RETURNING *`,
        [c.clanId, p.id, month, day, leap, b.leapPolicy, b.day30Policy, claimId, b.note, c.acct.id]);
      await kit.audit(q, c.clanId, c.acct.id, before.rows[0] ? 'memorial.update' : 'memorial.create', 'memorial', r.rows[0].id,
        before.rows[0] ? memorialDto(before.rows[0]) : null, memorialDto(r.rows[0]));
      return { ...memorialDto(r.rows[0]), next: occurrences(r.rows[0], localDate(kit.now()), 3) };
    });
  });

  app.get('/clans/:clanId/persons/:personId/memorial', async (req) => {
    const c = await kit.clanRequest(req);
    const p = await kit.visiblePerson(c, (req.params as any).personId);
    const r = await db.query<any>('SELECT * FROM memorials WHERE person_id=$1 AND clan_id=$2', [p.id, c.clanId]);
    if (!r.rows[0]) return null;
    return { ...memorialDto(r.rows[0]), next: occurrences(r.rows[0], localDate(kit.now()), 3) };
  });

  app.get('/clans/:clanId/memorials/upcoming', async (req) => {
    const c = await kit.clanRequest(req);
    const qs = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), days: z.coerce.number().int().min(1).max(400).default(60) }).parse(req.query);
    let from = localDate(kit.now());
    if (qs.from) {
      const [y, m, d] = qs.from.split('-').map(Number) as [number, number, number];
      const t = new Date(Date.UTC(y, m - 1, d));
      if (t.getUTCDate() !== d || y < 1900 || y > 2190) throw new HttpError(400, 'invalid_from');
      from = { year: y, month: m, day: d };
    }
    return upcomingFor(kit, c, from, qs.days);
  });

  app.put('/clans/:clanId/reminders', async (req) => {
    const c = await kit.clanRequest(req);
    const b = z.object({ enabled: z.boolean(), daysBefore: z.number().int().min(0).max(60).default(3) }).parse(req.body);
    if (b.enabled) {
      await db.query(`INSERT INTO reminder_subscriptions (account_id, clan_id, days_before) VALUES ($1,$2,$3)
        ON CONFLICT (account_id, clan_id) DO UPDATE SET days_before = EXCLUDED.days_before`, [c.acct.id, c.clanId, b.daysBefore]);
    } else {
      await db.query('DELETE FROM reminder_subscriptions WHERE account_id=$1 AND clan_id=$2', [c.acct.id, c.clanId]);
    }
    // Respond with the stored state, not an echo of the request.
    const r = await db.query<any>('SELECT days_before FROM reminder_subscriptions WHERE account_id=$1 AND clan_id=$2', [c.acct.id, c.clanId]);
    return { enabled: !!r.rows[0], daysBefore: Number(r.rows[0]?.days_before ?? 3) };
  });

  app.get('/clans/:clanId/reminders', async (req) => {
    const c = await kit.clanRequest(req);
    const r = await db.query<any>('SELECT days_before FROM reminder_subscriptions WHERE account_id=$1 AND clan_id=$2', [c.acct.id, c.clanId]);
    return { enabled: !!r.rows[0], daysBefore: r.rows[0]?.days_before ?? 3 };
  });
}

