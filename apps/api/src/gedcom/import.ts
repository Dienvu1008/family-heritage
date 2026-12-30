/**
 * GEDCOM import workflow: upload -> preview report -> (mapping decisions) -> commit.
 * Imported facts are PROPOSED claims (origin IMPORT) with provenance; nothing becomes official without
 * review, and existing official facts are never overwritten (a differing value shows as DISPUTED).
 */
import { randomUUID, createHash } from 'node:crypto';
import type { HistoricalDate } from '@fh/core';
import type { Queryable } from '../db.js';
import { normName, parseGedcom, type GedFile, type GedIssue } from './parse.js';

export interface ImportEdge { kind: 'PARENT_CHILD' | 'SPOUSE'; a: string; b: string; subtype: string; startDate: string | null; fam: string }
export interface Analysis {
  file: GedFile;
  edges: ImportEdge[];
  issues: GedIssue[];
  inFileDuplicates: Array<{ xrefs: string[]; name: string; birthYear: number | null }>;
}
export interface Match { xref: string; personId: string; personName: string; strength: 'strong' | 'possible' }

const PEDI: Record<string, string> = { birth: 'BIOLOGICAL', adopted: 'ADOPTIVE', foster: 'FOSTER', sealing: 'UNKNOWN' };
const year = (d: { date: HistoricalDate | null } | null) => d?.date?.year ?? null;

export function analyse(buf: Buffer): Analysis {
  const file = parseGedcom(buf);
  const issues = [...file.issues];
  const ids = new Set(file.persons.map(p => p.xref));
  const byXref = new Map(file.persons.map(p => [p.xref, p] as const));
  const edges: ImportEdge[] = [];
  const bioCount = new Map<string, number>();
  for (const f of file.families) {
    const parents = [f.husb, f.wife].filter((x): x is string => !!x && ids.has(x));
    if (parents.length === 2) {
      const [a, b] = parents[0]! < parents[1]! ? [parents[0]!, parents[1]!] : [parents[1]!, parents[0]!];
      edges.push({ kind: 'SPOUSE', a, b, subtype: 'MARRIAGE', startDate: f.marriage, fam: f.xref });
    }
    for (const ch of f.children) {
      if (!ids.has(ch)) continue;
      const pedi = byXref.get(ch)!.famc.find(x => x.fam === f.xref)?.pedi ?? 'birth';
      for (const p of parents) {
        if (p === ch) { issues.push({ line: f.line, severity: 'error', code: 'self_relationship', message: `${ch} is listed as their own parent in ${f.xref}` }); continue; }
        let subtype = PEDI[pedi] ?? 'UNKNOWN';
        if (subtype === 'BIOLOGICAL') {
          const n = (bioCount.get(ch) ?? 0) + 1;
          bioCount.set(ch, n);
          if (n > 2) { subtype = 'UNKNOWN'; issues.push({ line: f.line, severity: 'warning', code: 'too_many_biological_parents', message: `${ch} has more than two birth parents; extra link imported as "unknown" type` }); }
        }
        edges.push({ kind: 'PARENT_CHILD', a: p, b: ch, subtype, startDate: null, fam: f.xref });
      }
    }
  }
  // Cycles inside the file (A is an ancestor of A): drop the closing edges and report them.
  const children = new Map<string, string[]>();
  const kept: ImportEdge[] = [];
  const reaches = (from: string, target: string) => {
    const stack = [from], seen = new Set<string>();
    while (stack.length) { const x = stack.pop()!; if (x === target) return true; if (seen.has(x)) continue; seen.add(x); stack.push(...(children.get(x) ?? [])); }
    return false;
  };
  for (const e of edges) {
    if (e.kind === 'PARENT_CHILD') {
      if (reaches(e.b, e.a)) { issues.push({ line: 0, severity: 'error', code: 'relationship_cycle', message: `${e.a} → ${e.b} would make a person their own ancestor; skipped` }); continue; }
      children.set(e.a, [...(children.get(e.a) ?? []), e.b]);
    }
    kept.push(e);
  }
  // Probable duplicates inside the file: same normalised name and birth year.
  const groups = new Map<string, string[]>();
  for (const p of file.persons) {
    const k = `${normName(p.fullName)}|${year(p.birth) ?? ''}`;
    groups.set(k, [...(groups.get(k) ?? []), p.xref]);
  }
  const inFileDuplicates = [...groups.entries()].filter(([, x]) => x.length > 1)
    .map(([k, xrefs]) => ({ xrefs, name: byXref.get(xrefs[0]!)!.fullName, birthYear: k.split('|')[1] ? Number(k.split('|')[1]) : null }));
  return { file, edges: kept, issues, inFileDuplicates };
}

/** Candidate existing persons (visible to the importer) with the same normalised name. */
export function matchExisting(a: Analysis, existing: Array<{ id: string; full_name: string; birth_year: number | null }>): Match[] {
  const idx = new Map<string, typeof existing>();
  for (const e of existing) { const k = normName(e.full_name); idx.set(k, [...(idx.get(k) ?? []), e]); }
  const out: Match[] = [];
  for (const p of a.file.persons) {
    const by = year(p.birth);
    for (const e of idx.get(normName(p.fullName)) ?? []) {
      if (by !== null && e.birth_year !== null && by !== e.birth_year) continue;
      out.push({ xref: p.xref, personId: e.id, personName: e.full_name, strength: by !== null && by === e.birth_year ? 'strong' : 'possible' });
    }
  }
  return out;
}

export type Decision = 'NEW' | 'SKIP' | { mergeInto: string };

export interface CommitResult {
  personsCreated: number; personsMerged: number; personsSkipped: number; claimsProposed: number; claimsSkippedSameValue: number;
  relationshipsCreated: number; relationshipsSkipped: number; cyclesPrevented: number; sourcesCreated: number; datesKeptAsText: number;
}

/**
 * Writes the import in the caller's transaction (which must hold the clan's relationship lock).
 * `existingVisible` lists merge targets the importer may use.
 */
export async function commitImport(q: Queryable, p: {
  clanId: string; branchId: string | null; actor: string; batchId: string; filename: string; sha256: string;
  analysis: { persons: GedFile['persons']; edges: ImportEdge[] }; decisions: Record<string, Decision>; allowedMergeTargets: Set<string>; now: Date;
}): Promise<CommitResult> {
  const r: CommitResult = { personsCreated: 0, personsMerged: 0, personsSkipped: 0, claimsProposed: 0, claimsSkippedSameValue: 0, relationshipsCreated: 0, relationshipsSkipped: 0, cyclesPrevented: 0, sourcesCreated: 0, datesKeptAsText: 0 };
  const chunks = <T>(xs: T[], n = 1000) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

  // Provenance: one source for the file plus one per distinct source title cited in it.
  const fileSource = randomUUID();
  await q.query('INSERT INTO sources (id, clan_id, kind, title, citation, created_by) VALUES ($1,$2,$3,$4,$5,$6)',
    [fileSource, p.clanId, 'DOCUMENT', `Tệp GEDCOM: ${p.filename || 'không tên'}`.slice(0, 300), `SHA-256 ${p.sha256}; nhập ngày ${p.now.toISOString().slice(0, 10)}`, p.actor]);
  r.sourcesCreated++;
  const titleSource = new Map<string, string>();
  for (const per of p.analysis.persons) for (const t of per.sources) if (!titleSource.has(t) && titleSource.size < 500) titleSource.set(t, randomUUID());
  for (const c of chunks([...titleSource.entries()])) {
    await q.query(`INSERT INTO sources (id, clan_id, kind, title, citation, created_by)
      SELECT x.id, $1, 'OTHER', x.title, 'Trích từ tệp GEDCOM', $2 FROM jsonb_to_recordset($3::jsonb) AS x(id uuid, title text)`,
      [p.clanId, p.actor, JSON.stringify(c.map(([title, id]) => ({ id, title })))]);
    r.sourcesCreated += c.length;
  }

  // Persons.
  const idOf = new Map<string, string>();
  const newRows: any[] = [];
  for (const per of p.analysis.persons) {
    const d = p.decisions[per.xref] ?? 'NEW';
    if (d === 'SKIP') { r.personsSkipped++; continue; }
    if (typeof d === 'object') {
      if (!p.allowedMergeTargets.has(d.mergeInto)) throw Object.assign(new Error('invalid merge target'), { code: 'invalid_merge_target', xref: per.xref });
      idOf.set(per.xref, d.mergeInto); r.personsMerged++; continue;
    }
    const id = randomUUID();
    idOf.set(per.xref, id);
    newRows.push({ id, full_name: per.fullName, given: per.given, family: per.surname, sex: per.sex, deceased: per.deceased || null, ref: per.xref });
  }
  for (const c of chunks(newRows)) {
    await q.query(`INSERT INTO persons (id, clan_id, branch_id, owner_id, state, full_name, given_name, family_name, sex, is_deceased, import_batch_id, import_ref, created_at, updated_at)
      SELECT x.id, $1, $2, $3, 'SHARED', x.full_name, x.given, x.family, x.sex, x.deceased, $4, x.ref, $5, $5
      FROM jsonb_to_recordset($6::jsonb) AS x(id uuid, full_name text, given text, family text, sex text, deceased boolean, ref text)`,
      [p.clanId, p.branchId, p.actor, p.batchId, p.now, JSON.stringify(c)]);
    r.personsCreated += c.length;
  }

  // Claims (PROPOSED, origin IMPORT), skipping values identical to an existing official or proposed claim.
  const targets = [...new Set(idOf.values())];
  const existing = await q.query<any>(`SELECT person_id, field, value FROM claims WHERE clan_id=$1 AND person_id = ANY($2::uuid[]) AND status IN ('OFFICIAL','PROPOSED')`, [p.clanId, targets]);
  const seen = new Set(existing.rows.map(e => `${e.person_id}|${e.field}|${JSON.stringify(e.value)}`));
  const claimRows: any[] = [];
  const evidenceRows: any[] = [];
  const add = (personId: string, field: string, value: unknown, xref: string, titles: string[]) => {
    const k = `${personId}|${field}|${JSON.stringify(value)}`;
    if (seen.has(k)) { r.claimsSkippedSameValue++; return; }
    seen.add(k);
    const id = randomUUID();
    claimRows.push({ id, person_id: personId, field, value, note: `Nhập từ GEDCOM (${xref})` });
    evidenceRows.push({ claim_id: id, source_id: fileSource });
    for (const t of titles) { const s = titleSource.get(t); if (s) evidenceRows.push({ claim_id: id, source_id: s }); }
  };
  for (const per of p.analysis.persons) {
    const pid = idOf.get(per.xref);
    if (!pid) continue;
    add(pid, 'FULL_NAME', { text: per.fullName }, per.xref, per.sources);
    if (per.sex !== 'UNKNOWN') add(pid, 'SEX', { sex: per.sex }, per.xref, per.sources);
    for (const [ev, dateField, placeField] of [[per.birth, 'BIRTH_DATE', 'BIRTH_PLACE'], [per.death, 'DEATH_DATE', 'DEATH_PLACE']] as const) {
      if (!ev) continue;
      if (ev.date) add(pid, dateField, { date: ev.date }, per.xref, per.sources);
      else if (ev.dateText) r.datesKeptAsText++;
      if (ev.place) add(pid, placeField, { text: ev.place }, per.xref, per.sources);
    }
    if (per.occupation) add(pid, 'OCCUPATION', { text: per.occupation }, per.xref, per.sources);
  }
  for (const c of chunks(claimRows)) {
    await q.query(`INSERT INTO claims (id, clan_id, person_id, field, value, confidence, status, origin, note, author_id, created_at, updated_at)
      SELECT x.id, $1, x.person_id, x.field, x.value, 'REPORTED', 'PROPOSED', 'IMPORT', x.note, $2, $3, $3
      FROM jsonb_to_recordset($4::jsonb) AS x(id uuid, person_id uuid, field text, value jsonb, note text)`, [p.clanId, p.actor, p.now, JSON.stringify(c)]);
    r.claimsProposed += c.length;
  }
  for (const c of chunks(evidenceRows, 2000)) {
    await q.query(`INSERT INTO claim_evidence (claim_id, source_id, note, added_by)
      SELECT x.claim_id, x.source_id, '', $1 FROM jsonb_to_recordset($2::jsonb) AS x(claim_id uuid, source_id uuid) ON CONFLICT DO NOTHING`,
      [p.actor, JSON.stringify(c)]);
  }
  // GEDCOM notes become shared notes on the person (discussion, not facts).
  const noteRows = p.analysis.persons.flatMap(per => idOf.get(per.xref) ? per.notes.filter(n => n.trim()).slice(0, 5).map(body => ({ person_id: idOf.get(per.xref), body: body.slice(0, 20000) })) : []);
  for (const c of chunks(noteRows)) {
    await q.query(`INSERT INTO notes (owner_id, clan_id, person_id, visibility, body, created_at, updated_at)
      SELECT $1, $2, x.person_id, 'SHARED', x.body, $3, $3 FROM jsonb_to_recordset($4::jsonb) AS x(person_id uuid, body text)`,
      [p.actor, p.clanId, p.now, JSON.stringify(c)]);
  }

  // Relationships with a cycle check against the whole clan graph (existing + new edges).
  const ex = await q.query<any>("SELECT person_a, person_b, subtype FROM relationships WHERE clan_id=$1 AND type='PARENT_CHILD'", [p.clanId]);
  const children = new Map<string, string[]>();
  const bio = new Map<string, number>();
  for (const e of ex.rows) {
    children.set(e.person_a, [...(children.get(e.person_a) ?? []), e.person_b]);
    if (e.subtype === 'BIOLOGICAL') bio.set(e.person_b, (bio.get(e.person_b) ?? 0) + 1);
  }
  const reaches = (from: string, target: string) => {
    const stack = [from], seen2 = new Set<string>();
    while (stack.length) { const x = stack.pop()!; if (x === target) return true; if (seen2.has(x)) continue; seen2.add(x); for (const y of children.get(x) ?? []) stack.push(y); }
    return false;
  };
  const relRows: any[] = [];
  for (const e of p.analysis.edges) {
    const a = idOf.get(e.a), b = idOf.get(e.b);
    if (!a || !b || a === b) { r.relationshipsSkipped++; continue; }
    if (e.kind === 'PARENT_CHILD') {
      if (reaches(b, a)) { r.cyclesPrevented++; r.relationshipsSkipped++; continue; }
      let subtype = e.subtype;
      if (subtype === 'BIOLOGICAL') {
        const n = (bio.get(b) ?? 0) + 1;
        if (n > 2) subtype = 'UNKNOWN'; else bio.set(b, n);
      }
      children.set(a, [...(children.get(a) ?? []), b]);
      relRows.push({ type: 'PARENT_CHILD', a, b, subtype, start: null });
    } else {
      const [x, y] = a < b ? [a, b] : [b, a];
      relRows.push({ type: 'SPOUSE', a: x, b: y, subtype: 'MARRIAGE', start: e.startDate });
    }
  }
  for (const c of chunks(relRows)) {
    const ins = await q.query<any>(`INSERT INTO relationships (clan_id, type, person_a, person_b, subtype, certainty, start_date, note, created_by, created_at)
      SELECT $1, x.type, x.a, x.b, x.subtype, 'REPORTED', x.start, 'Nhập từ GEDCOM', $2, $3
      FROM jsonb_to_recordset($4::jsonb) AS x(type text, a uuid, b uuid, subtype text, start text)
      ON CONFLICT DO NOTHING RETURNING id`, [p.clanId, p.actor, p.now, JSON.stringify(c)]);
    r.relationshipsCreated += ins.rows.length;
    r.relationshipsSkipped += c.length - ins.rows.length;
  }
  return r;
}

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
