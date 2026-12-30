import type { FastifyInstance } from 'fastify';
import { counterpart, type HistoricalDate } from '@fh/core';
import type { Kit } from '../kit.js';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const QUAL: Record<string, string> = { EXACT: '', ABOUT: 'ABT ', BEFORE: 'BEF ', AFTER: 'AFT ' };

/** GEDCOM 5.5.1 date. Lunar dates are converted to solar when complete; otherwise only noted. */
export function gedcomDate(d: HistoricalDate): { date: string | null; note: string | null } {
  const lunarNote = d.calendar === 'LUNAR'
    ? `Âm lịch: ${d.day ? d.day + '/' : ''}${d.month ? d.month + (d.leap ? ' (nhuận)' : '') + '/' : ''}${d.year}` : null;
  const solar = d.calendar === 'SOLAR' ? d : counterpart(d);
  if (!solar) return { date: null, note: lunarNote };
  const parts = [solar.day, solar.month ? MONTHS[solar.month - 1] : null, solar.year].filter(x => x != null);
  return { date: QUAL[d.qualifier] + parts.join(' '), note: lunarNote };
}

const clean = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/@/g, '@@').slice(0, 240);

/**
 * Safe export (INV-PR-3): only SHARED-lifecycle persons visible to the caller; never PERSONAL records,
 * not even the caller's own; only OFFICIAL claims; persons not known to be deceased are exported
 * with name only (living-person privacy).
 */
export async function registerExport(app: FastifyInstance, kit: Kit) {
  const { db } = kit;
  app.get('/clans/:clanId/export.ged', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const persons = await db.query<any>(
      `SELECT p.* FROM persons p WHERE ${kit.VISIBLE('p')} AND p.state IN ('SHARED','PROPOSED','APPROVED','OFFICIAL') ORDER BY p.created_at`,
      kit.visParams(c));
    const ids = persons.rows.map(p => p.id);
    const claims = await db.query<any>("SELECT person_id, field, value FROM claims WHERE clan_id=$1 AND status='OFFICIAL' AND person_id = ANY($2::uuid[])", [c.clanId, ids]);
    const rels = await db.query<any>('SELECT * FROM relationships WHERE clan_id=$1 AND person_a = ANY($2::uuid[]) AND person_b = ANY($2::uuid[])', [c.clanId, ids]);
    const clan = await db.query<any>('SELECT name FROM clans WHERE id=$1', [c.clanId]);

    const xref = new Map(ids.map((id, i) => [id, `@I${i + 1}@`]));
    const out: string[] = ['0 HEAD', '1 SOUR FAMILY_HERITAGE', '1 GEDC', '2 VERS 5.5.1', '2 FORM LINEAGE-LINKED', '1 CHAR UTF-8',
      `1 NOTE ${clean(clan.rows[0].name)}`];
    const fams = new Map<string, { husb?: string; wife?: string; partners: string[]; children: Array<{ id: string; pedi: string }> }>();
    const famKey = (a: string[]) => [...a].sort().join('+');
    const fam = (partners: string[]) => {
      const k = famKey(partners);
      if (!fams.has(k)) fams.set(k, { partners: [...partners].sort(), children: [] });
      return fams.get(k)!;
    };
    for (const r of rels.rows.filter(r => r.type === 'SPOUSE')) fam([r.person_a, r.person_b]);
    const parentsOf = new Map<string, Array<{ parent: string; subtype: string }>>();
    for (const r of rels.rows.filter(r => r.type === 'PARENT_CHILD')) {
      if (!parentsOf.has(r.person_b)) parentsOf.set(r.person_b, []);
      parentsOf.get(r.person_b)!.push({ parent: r.person_a, subtype: r.subtype });
    }
    for (const [child, ps] of parentsOf) {
      const bySub = new Map<string, string[]>();
      for (const p of ps) bySub.set(p.subtype, [...(bySub.get(p.subtype) ?? []), p.parent]);
      for (const [sub, parents] of bySub) {
        const groups = parents.length === 2 ? [parents] : parents.map(p => [p]);
        for (const g of groups) fam(g).children.push({ id: child, pedi: sub === 'ADOPTIVE' ? 'adopted' : sub === 'FOSTER' ? 'foster' : sub === 'BIOLOGICAL' ? 'birth' : '' });
      }
    }
    const famXref = new Map([...fams.keys()].map((k, i) => [k, `@F${i + 1}@`]));
    const famsOf = (id: string) => [...fams.entries()].filter(([, f]) => f.partners.includes(id)).map(([k]) => famXref.get(k)!);
    const famcOf = (id: string) => [...fams.entries()].flatMap(([k, f]) => f.children.filter(ch => ch.id === id).map(ch => ({ x: famXref.get(k)!, pedi: ch.pedi })));

    for (const p of persons.rows) {
      out.push(`0 ${xref.get(p.id)} INDI`, `1 NAME ${clean(p.full_name)}`, `1 SEX ${p.sex === 'MALE' ? 'M' : p.sex === 'FEMALE' ? 'F' : 'U'}`);
      if (p.is_deceased === true) {
        for (const cl of claims.rows.filter(x => x.person_id === p.id)) {
          const tag = { BIRTH_DATE: 'BIRT', DEATH_DATE: 'DEAT' }[cl.field as string];
          if (tag) {
            const g = gedcomDate(cl.value.date);
            out.push(`1 ${tag}`);
            if (g.date) out.push(`2 DATE ${g.date}`);
            if (g.note) out.push(`2 NOTE ${clean(g.note)}`);
          } else if (cl.field === 'BIRTH_PLACE' || cl.field === 'DEATH_PLACE') {
            out.push(`1 ${cl.field === 'BIRTH_PLACE' ? 'BIRT' : 'DEAT'}`, `2 PLAC ${clean(cl.value.text)}`);
          } else if (cl.field === 'OCCUPATION') out.push(`1 OCCU ${clean(cl.value.text)}`);
        }
      } else {
        out.push('1 NOTE Living or unknown: details withheld');
      }
      for (const f of famcOf(p.id)) { out.push(`1 FAMC ${f.x}`); if (f.pedi) out.push(`2 PEDI ${f.pedi}`); }
      for (const f of famsOf(p.id)) out.push(`1 FAMS ${f}`);
    }
    const sexOf = new Map(persons.rows.map(p => [p.id, p.sex]));
    for (const [k, f] of fams) {
      out.push(`0 ${famXref.get(k)} FAM`);
      const tagged = f.partners.map(id => ({ id, tag: sexOf.get(id) === 'FEMALE' ? 'WIFE' : 'HUSB' }))
        .sort((a, b) => (a.tag === b.tag ? 0 : a.tag === 'HUSB' ? -1 : 1));
      for (const p of tagged) out.push(`1 ${p.tag} ${xref.get(p.id)}`);
      for (const ch of f.children) out.push(`1 CHIL ${xref.get(ch.id)}`);
    }
    out.push('0 TRLR');
    return reply.header('Content-Type', 'text/plain; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="family-heritage.ged"')
      .header('Cache-Control', 'private, no-store')
      .send(out.join('\r\n') + '\r\n');
  });
}

