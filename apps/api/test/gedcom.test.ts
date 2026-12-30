// Phase 4: GEDCOM import (parser, preview, mapping, commit, provenance, governance, scale).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { GedcomError, normName, parseGedDate, parseGedcom } from '../src/gedcom/parse.js';
import { analyse } from '../src/gedcom/import.js';
import { harness, type Harness } from './harness.js';

const fixture = (n: string) => readFileSync(new URL(`./fixtures/gedcom/${n}`, import.meta.url));
let h: Harness;
beforeAll(async () => { h = await harness(); });
afterAll(async () => { await h?.close(); });

const post = (t: string, url: string, body?: unknown) => h.call(t, 'POST', url, body ?? {});
const get = (t: string, url: string) => h.call(t, 'GET', url);
const upload = (t: string, clan: string, data: Buffer, q = '') =>
  h.app.inject({ method: 'POST', url: `/clans/${clan}/imports?filename=gia-pha.ged${q}`, payload: data, headers: { authorization: `Bearer ${t}`, 'content-type': 'application/octet-stream' } });

describe('GEDCOM parser', () => {
  it('reads Vietnamese UTF-8 names in family-name-first order, events, sources, notes with CONT, adoption', () => {
    const f = parseGedcom(fixture('vietnamese.ged'));
    expect(f.version).toBe('5.5.1');
    expect(f.persons).toHaveLength(8);
    const to = f.persons.find(p => p.xref === '@I1@')!;
    expect(to).toMatchObject({ fullName: 'Nguyễn Văn Tổ', sex: 'MALE', deceased: true, occupation: 'Thầy đồ' });
    expect(to.birth).toMatchObject({ place: 'Làng Đông Ngạc, Hà Nội', date: { year: 1880, qualifier: 'ABOUT' } });
    expect(to.death!.date).toMatchObject({ year: 1945, month: 2, day: 3 });
    expect(to.notes[0]).toBe('Cụ dạy chữ Nho ở đình làng\nvà làm thuốc nam.');
    expect(to.sources).toEqual(['Gia phả họ Nguyễn chép tay năm 1950']);
    expect(f.persons.find(p => p.xref === '@I5@')!.famc).toEqual([{ fam: '@F2@', pedi: 'adopted' }]);
    const a = analyse(fixture('vietnamese.ged'));
    expect(a.edges.filter(e => e.kind === 'SPOUSE')).toHaveLength(3); // two marriages of I1 + one
    expect(a.edges.find(e => e.b === '@I5@')!.subtype).toBe('ADOPTIVE');
  });

  it('parses GEDCOM dates and keeps unsupported ones as text', () => {
    expect(parseGedDate('12 MAR 1912')).toMatchObject({ year: 1912, month: 3, day: 12, qualifier: 'EXACT' });
    expect(parseGedDate('BEF 1900')).toMatchObject({ year: 1900, qualifier: 'BEFORE' });
    expect(parseGedDate('BET 1900 AND 1910')).toMatchObject({ year: 1900, qualifier: 'ABOUT', original: 'BET 1900 AND 1910' });
    expect(parseGedDate('@#DJULIAN@ 1 JAN 1700')).toBeNull();
    expect(parseGedDate('30 FEB 1950')).toBeNull();
    expect(parseGedDate('Tết năm Giáp Thân')).toBeNull();
  });

  it('handles UTF-16 with BOM and rejects ANSEL and non-GEDCOM input with clear errors', () => {
    const text = fixture('vietnamese.ged').toString('utf8');
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    expect(parseGedcom(utf16).persons.find(p => p.xref === '@I1@')!.fullName).toBe('Nguyễn Văn Tổ');
    const ansel = Buffer.from('0 HEAD\n1 CHAR ANSEL\n0 TRLR\n', 'latin1');
    expect(() => parseGedcom(ansel)).toThrow(GedcomError);
    expect(() => parseGedcom(Buffer.from('<html>not gedcom</html>'))).toThrow(/0 HEAD/);
  });

  it('reports malformed records, unknown references, cycles, self-parents, extra birth parents and duplicates', () => {
    const a = analyse(fixture('broken.ged'));
    const codes = a.issues.map(i => i.code);
    for (const c of ['malformed_line', 'bad_level', 'unsupported_date', 'missing_person', 'missing_name', 'relationship_cycle', 'self_relationship', 'too_many_biological_parents', 'missing_parents']) {
      expect(codes, c).toContain(c);
    }
    expect(a.issues.find(i => i.code === 'malformed_line')!.line).toBe(5);
    expect(a.inFileDuplicates).toEqual([expect.objectContaining({ xrefs: ['@E@', '@E2@'], birthYear: 1900 })]);
    // the cycle-closing edge is not imported
    const pc = a.edges.filter(e => e.kind === 'PARENT_CHILD');
    expect(pc.some(e => e.a === '@B@' && e.b === '@A@') && pc.some(e => e.a === '@A@' && e.b === '@B@')).toBe(false);
    expect(normName('Trùng Vũ Đỗ')).toBe(normName('trung vu do'));
  });
});

describe('GEDCOM import workflow', () => {
  async function clan(prefix: string) {
    const admin = await h.user(`${prefix}_admin`);
    const id = (await post(admin.token, '/clans', { name: `Họ ${prefix}` })).json.id as string;
    return { admin, id };
  }

  it('preview creates nothing; commit creates persons, PROPOSED claims with provenance, relationships; review makes facts official', async () => {
    const c = await clan('gi1');
    const up = await upload(c.admin.token, c.id, fixture('vietnamese.ged'));
    expect(up.statusCode, up.body).toBe(201);
    const batch = JSON.parse(up.body);
    expect(batch.report.counts).toMatchObject({ persons: 8, families: 3, spouses: 3 });
    expect((await get(c.admin.token, `/clans/${c.id}/persons`)).json).toEqual([]); // nothing written yet

    const done = await post(c.admin.token, `/clans/${c.id}/imports/${batch.id}/commit`, {});
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    // 3 families: each a marriage plus two parent links per child
    expect(done.json.result).toMatchObject({ personsCreated: 8, relationshipsCreated: 9, cyclesPrevented: 0 });
    expect((await post(c.admin.token, `/clans/${c.id}/imports/${batch.id}/commit`, {})).json.error).toBe('illegal_transition');

    const persons = (await get(c.admin.token, `/clans/${c.id}/persons?q=Tổ`)).json;
    expect(persons[0].fullName).toBe('Nguyễn Văn Tổ');
    const claims = (await get(c.admin.token, `/clans/${c.id}/persons/${persons[0].id}/claims`)).json;
    expect(claims.every((x: any) => x.status === 'PROPOSED' && x.origin === 'IMPORT')).toBe(true);
    const occ = claims.find((x: any) => x.field === 'OCCUPATION');
    expect(occ.evidence.map((e: any) => e.title)).toEqual(expect.arrayContaining([expect.stringMatching(/^Tệp GEDCOM: gia-pha\.ged/), 'Gia phả họ Nguyễn chép tay năm 1950']));
    const facts = (await get(c.admin.token, `/clans/${c.id}/persons/${persons[0].id}/facts`)).json;
    expect(facts.OCCUPATION.state).toBe('PENDING'); // not official until reviewed
    expect((await post(c.admin.token, `/clans/${c.id}/claims/${occ.id}/review`, { decision: 'APPROVE', reason: 'Đối chiếu gia phả' })).json.status).toBe('OFFICIAL');
    // notes became shared notes; tree is connected
    expect((await get(c.admin.token, `/clans/${c.id}/persons/${persons[0].id}/notes`)).json[0].body).toContain('thuốc nam');
    const tree = (await get(c.admin.token, `/clans/${c.id}/persons/${persons[0].id}/descendants?depth=3`)).json;
    expect(tree.nodes.map((n: any) => n.fullName).sort()).toEqual(['Nguyễn Văn Cháu', 'Nguyễn Văn Cả', 'Nguyễn Văn Nuôi', 'Nguyễn Văn Tổ']);
    const audit = (await get(c.admin.token, `/clans/${c.id}/audit`)).json.find((a: any) => a.action === 'import.commit');
    expect(audit.after).toMatchObject({ personsCreated: 8 });
  });

  it('suggests existing persons; merging adds proposals without overwriting official facts (conflict becomes DISPUTED)', async () => {
    const c = await clan('gi2');
    const existing = (await post(c.admin.token, `/clans/${c.id}/persons`, { fullName: 'Nguyễn Văn Cả' })).json.id;
    await post(c.admin.token, `/clans/${c.id}/persons/${existing}/claims`, { field: 'BIRTH_DATE', value: { date: { calendar: 'SOLAR', year: 1912 } }, approveReason: 'Giấy khai sinh' });
    await post(c.admin.token, `/clans/${c.id}/persons/${existing}/claims`, { field: 'SEX', value: { sex: 'MALE' }, approveReason: 'ok' });
    const batch = JSON.parse((await upload(c.admin.token, c.id, fixture('vietnamese.ged'))).body);
    const m = batch.report.matches.find((x: any) => x.xref === '@I4@');
    expect(m).toMatchObject({ personId: existing, strength: 'strong' });
    const done = await post(c.admin.token, `/clans/${c.id}/imports/${batch.id}/commit`, { decisions: { '@I4@': { mergeInto: existing }, '@I8@': 'SKIP' } });
    expect(done.json.result).toMatchObject({ personsCreated: 6, personsMerged: 1, personsSkipped: 1 });
    expect(done.json.result.claimsSkippedSameValue).toBeGreaterThanOrEqual(1); // SEX identical to the official value
    const facts = (await get(c.admin.token, `/clans/${c.id}/persons/${existing}/facts`)).json;
    expect(facts.BIRTH_DATE.official.value.date).toMatchObject({ year: 1912, month: null }); // official value untouched
    expect(facts.BIRTH_DATE.state).toBe('DISPUTED'); // imported 12 MAR 1912 is a competing proposal
    expect((await get(c.admin.token, `/clans/${c.id}/persons?q=Mồ Côi`)).json).toEqual([]);
    // merge target outside visibility is refused
    const other = await clan('gi2b');
    const foreign = (await post(other.admin.token, `/clans/${other.id}/persons`, { fullName: 'X' })).json.id;
    const b2 = JSON.parse((await upload(c.admin.token, c.id, fixture('vietnamese.ged'))).body);
    expect((await post(c.admin.token, `/clans/${c.id}/imports/${b2.id}/commit`, { decisions: { '@I1@': { mergeInto: foreign } } })).json.error).toBe('invalid_merge_target');
  });

  it('never creates a cycle with existing relationships; broken files import what is valid', async () => {
    const c = await clan('gi3');
    const b1 = JSON.parse((await upload(c.admin.token, c.id, fixture('broken.ged'))).body);
    expect(b1.report.counts.errors).toBeGreaterThan(0);
    const r1 = await post(c.admin.token, `/clans/${c.id}/imports/${b1.id}/commit`, {});
    expect(r1.status).toBe(200);
    // C got at most two biological parents
    const cId = (await get(c.admin.token, `/clans/${c.id}/persons?q=Chi`)).json[0].id;
    const rels = (await get(c.admin.token, `/clans/${c.id}/persons/${cId}/relationships`)).json.filter((x: any) => x.type === 'PARENT_CHILD' && x.personB === cId);
    expect(rels.filter((x: any) => x.subtype === 'BIOLOGICAL').length).toBeLessThanOrEqual(2);
    // Now import the Vietnamese file and make its root the child of its own grandchild in the existing data.
    const b2 = JSON.parse((await upload(c.admin.token, c.id, fixture('vietnamese.ged'))).body);
    await post(c.admin.token, `/clans/${c.id}/imports/${b2.id}/commit`, {});
    const to = (await get(c.admin.token, `/clans/${c.id}/persons?q=Văn Tổ`)).json[0].id;
    const chau = (await get(c.admin.token, `/clans/${c.id}/persons?q=Văn Cháu`)).json[0].id;
    expect((await post(c.admin.token, `/clans/${c.id}/relationships`, { type: 'PARENT_CHILD', personA: chau, personB: to })).json.error).toBe('relationship_cycle');
  });

  it('governance: viewers cannot import; batches are private to their creator; discard works; bad files give clear errors', async () => {
    const c = await clan('gi4');
    const v = await h.user('gi4_v');
    await post(c.admin.token, `/clans/${c.id}/grants`, { subjectEmail: v.email, role: 'VIEWER' });
    expect((await upload(v.token, c.id, fixture('vietnamese.ged'))).statusCode).toBe(403);
    const b = JSON.parse((await upload(c.admin.token, c.id, fixture('vietnamese.ged'))).body);
    expect((await get(v.token, `/clans/${c.id}/imports/${b.id}`)).status).toBe(404);
    expect((await post(c.admin.token, `/clans/${c.id}/imports/${b.id}/discard`)).status).toBe(204);
    expect((await post(c.admin.token, `/clans/${c.id}/imports/${b.id}/commit`)).json.error).toBe('illegal_transition');
    const bad = await upload(c.admin.token, c.id, Buffer.from('0 HEAD\n1 CHAR ANSEL\n0 TRLR\n', 'latin1'));
    expect(JSON.parse(bad.body).error).toBe('gedcom_unsupported_encoding');
    expect(JSON.parse((await upload(c.admin.token, c.id, Buffer.from('hello'))).body).error).toBe('gedcom_not_gedcom');
  });

  it('imports a 3000-person, 10-generation file within a reasonable time', async () => {
    const c = await clan('gi5');
    const lines = ['0 HEAD', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8'];
    const N = 3000;
    for (let i = 0; i < N; i++) lines.push(`0 @I${i}@ INDI`, `1 NAME Người ${i} /Nguyễn/`, `1 SEX ${i % 2 ? 'F' : 'M'}`, '1 BIRT', `2 DATE ${1700 + Math.floor(i / 10)}`);
    for (let i = 1; i < N; i++) lines.push(`0 @F${i}@ FAM`, `1 HUSB @I${Math.floor((i - 1) / 3)}@`, `1 CHIL @I${i}@`);
    lines.push('0 TRLR');
    const t0 = Date.now();
    const b = JSON.parse((await upload(c.admin.token, c.id, Buffer.from(lines.join('\n')))).body);
    const r = await post(c.admin.token, `/clans/${c.id}/imports/${b.id}/commit`, {});
    const ms = Date.now() - t0;
    expect(r.json.result).toMatchObject({ personsCreated: N, relationshipsCreated: N - 1 });
    expect(ms).toBeLessThan(240_000);
    console.log(`GEDCOM import of ${N} persons: ${ms} ms`);
  }, 300_000);
});
