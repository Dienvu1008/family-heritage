/**
 * GEDCOM reader for import (docs/domain/gedcom-import.md).
 *
 * Supported: GEDCOM 5.5 / 5.5.1 lineage-linked files and the common subset of 7.0, encoded as UTF-8
 * (with or without BOM), UTF-16 (BOM) or ASCII. ANSEL-encoded files are rejected with a clear error
 * (convert them to UTF-8 in the source program first). Unknown tags are ignored and counted.
 *
 * The reader is a single pass over lines (no full tree is built), so memory is proportional to the
 * extracted persons and families, not to the file's structure. Input size is limited by the caller.
 */
import { validateHistoricalDate, type HistoricalDate } from '@fh/core';

export interface GedPerson {
  xref: string; line: number; fullName: string; given: string | null; surname: string | null;
  sex: 'MALE' | 'FEMALE' | 'OTHER' | 'UNKNOWN';
  birth: { date: HistoricalDate | null; dateText: string | null; place: string | null } | null;
  death: { date: HistoricalDate | null; dateText: string | null; place: string | null } | null;
  deceased: boolean;
  occupation: string | null;
  notes: string[];
  /** Source titles cited for this person. */
  sources: string[];
  famc: Array<{ fam: string; pedi: string | null }>;
}
export interface GedFamily { xref: string; line: number; husb: string | null; wife: string | null; children: string[]; marriage: string | null; divorced: boolean }
export interface GedIssue { line: number; severity: 'error' | 'warning'; code: string; message: string }
export interface GedFile {
  version: string | null; encoding: string; persons: GedPerson[]; families: GedFamily[];
  issues: GedIssue[]; ignoredTags: Record<string, number>;
}

export class GedcomError extends Error {
  constructor(public code: 'unsupported_encoding' | 'not_gedcom' | 'too_large', message: string) { super(message); this.name = 'GedcomError'; }
}

export const LIMITS = { maxPersons: 50_000, maxFamilies: 50_000, maxLineLength: 4096 };

export function decode(buf: Buffer): { text: string; encoding: string } {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { text: buf.subarray(3).toString('utf8'), encoding: 'UTF-8' };
  if (buf[0] === 0xff && buf[1] === 0xfe) return { text: buf.subarray(2).toString('utf16le'), encoding: 'UTF-16LE' };
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2)); swapped.swap16();
    return { text: swapped.toString('utf16le'), encoding: 'UTF-16BE' };
  }
  const head = buf.subarray(0, 4096).toString('latin1');
  const charTag = head.match(/(?:^|\n)[ \t]*1 CHAR[ \t]+([^\s]+)/)?.[1]?.toUpperCase();
  if (charTag === 'ANSEL') throw new GedcomError('unsupported_encoding', 'ANSEL encoding is not supported; export the file as UTF-8');
  const text = buf.toString('utf8');
  if (text.includes('\uFFFD') && charTag !== 'UTF-8') throw new GedcomError('unsupported_encoding', `Unsupported character set ${charTag ?? 'unknown'}; export the file as UTF-8`);
  return { text, encoding: charTag ?? 'UTF-8' };
}

const MONTHS: Record<string, number> = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };

/** GEDCOM date phrase -> structured date (Gregorian only). Returns null for unsupported forms; the text is kept as `original`. */
export function parseGedDate(raw: string): HistoricalDate | null {
  let s = raw.trim().toUpperCase();
  if (!s || s.startsWith('@#D') && !s.startsWith('@#DGREGORIAN@')) return null; // Julian, Hebrew, French calendars
  s = s.replace('@#DGREGORIAN@', '').trim();
  let qualifier: HistoricalDate['qualifier'] = 'EXACT';
  const q = s.match(/^(ABT|EST|CAL|BEF|AFT|BET|FROM|TO|INT)\s+(.*)$/);
  if (q) {
    qualifier = q[1] === 'BEF' || q[1] === 'TO' ? 'BEFORE' : q[1] === 'AFT' || q[1] === 'FROM' ? 'AFTER' : 'ABOUT';
    s = q[2]!.replace(/\s+(AND|TO)\s+.*$/, '').replace(/\(.*\)$/, '').trim();
  }
  const m = s.match(/^(?:(\d{1,2})\s+)?(?:([A-Z]{3})\s+)?(\d{3,4})$/);
  if (!m) return null;
  const day = m[1] ? Number(m[1]) : null, month = m[2] ? MONTHS[m[2]] ?? -1 : null, year = Number(m[3]);
  if (month === -1) return null;
  try { return validateHistoricalDate({ calendar: 'SOLAR', year, month, day, qualifier, original: raw.trim().slice(0, 500) }); }
  catch { return null; }
}

export function parseGedcom(buf: Buffer): GedFile {
  const { text, encoding } = decode(buf);
  if (!/^\s*0 HEAD/.test(text.replace(/^\uFEFF/, ''))) throw new GedcomError('not_gedcom', 'File does not start with a GEDCOM header (0 HEAD)');
  const out: GedFile = { version: null, encoding, persons: [], families: [], issues: [], ignoredTags: {} };
  const ignored = new Map<string, number>(); // tag names come from the file: never used as object keys while parsing
  const sources = new Map<string, string>();
  const pendingSourceRefs: Array<{ person: GedPerson; xref: string }> = [];
  let rec: { kind: 'HEAD' | 'INDI' | 'FAM' | 'SOUR' | 'OTHER'; obj?: any } = { kind: 'OTHER' };
  const path: string[] = []; // tags by level
  let lastValueTarget: { set(v: string, conc: boolean): void } | null = null;
  let lineNo = 0, start = 0;
  const issue = (severity: GedIssue['severity'], code: string, message: string) => { if (out.issues.length < 2000) out.issues.push({ line: lineNo, severity, code, message }); };

  while (start <= text.length) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = text.length;
    const rawLine = text.slice(start, end).replace(/\r$/, '');
    start = end + 1;
    lineNo++;
    if (!rawLine.trim()) { if (end === text.length) break; continue; }
    if (rawLine.length > LIMITS.maxLineLength) { issue('warning', 'line_too_long', 'Line truncated'); }
    const m = rawLine.trim().slice(0, LIMITS.maxLineLength).match(/^(\d{1,2})\s+(?:(@[^@]+@)\s+)?([A-Za-z0-9_]+)(?:\s(.*))?$/);
    if (!m) { issue('warning', 'malformed_line', `Cannot parse line: ${rawLine.slice(0, 60)}`); continue; }
    const level = Number(m[1]), xref = m[2] ?? null, tag = m[3]!.toUpperCase(), value = m[4] ?? '';
    if (level > path.length) { issue('warning', 'bad_level', 'Level jumps by more than one'); continue; }
    path.length = level; path[level] = tag;

    if (tag === 'CONT' || tag === 'CONC') { lastValueTarget?.set(value, tag === 'CONC'); continue; }
    lastValueTarget = null;

    if (level === 0) {
      if (tag === 'HEAD') rec = { kind: 'HEAD' };
      else if (tag === 'INDI' && xref) {
        if (out.persons.length >= LIMITS.maxPersons) throw new GedcomError('too_large', `More than ${LIMITS.maxPersons} individuals`);
        const p: GedPerson = { xref, line: lineNo, fullName: '', given: null, surname: null, sex: 'UNKNOWN', birth: null, death: null, deceased: false, occupation: null, notes: [], sources: [], famc: [] };
        out.persons.push(p); rec = { kind: 'INDI', obj: p };
      } else if (tag === 'FAM' && xref) {
        if (out.families.length >= LIMITS.maxFamilies) throw new GedcomError('too_large', `More than ${LIMITS.maxFamilies} families`);
        const f: GedFamily = { xref, line: lineNo, husb: null, wife: null, children: [], marriage: null, divorced: false };
        out.families.push(f); rec = { kind: 'FAM', obj: f };
      } else if (tag === 'SOUR' && xref) { sources.set(xref, ''); rec = { kind: 'SOUR', obj: xref }; }
      else rec = { kind: 'OTHER' };
      continue;
    }

    if (rec.kind === 'HEAD') {
      if (path[1] === 'GEDC' && tag === 'VERS' && level === 2) out.version = value.trim();
      continue;
    }
    if (rec.kind === 'SOUR') {
      if (level === 1 && tag === 'TITL') {
        sources.set(rec.obj, value.trim());
        lastValueTarget = { set: (v, conc) => sources.set(rec.obj, (sources.get(rec.obj) + (conc ? '' : ' ') + v).slice(0, 300)) };
      }
      continue;
    }
    if (rec.kind === 'INDI') {
      const p = rec.obj as GedPerson;
      if (level === 1) {
        if (tag === 'NAME' && !p.fullName) {
          const sur = value.match(/\/([^/]*)\//)?.[1]?.trim() || null;
          const given = value.replace(/\/[^/]*\//, ' ').replace(/\s+/g, ' ').trim() || null;
          p.surname = sur; p.given = given;
          // Vietnamese order: family name first ("Nguyễn Văn An"); GEDCOM writes "Văn An /Nguyễn/".
          p.fullName = [sur, given].filter(Boolean).join(' ').slice(0, 300);
        } else if (tag === 'SEX') p.sex = value.trim().toUpperCase() === 'M' ? 'MALE' : value.trim().toUpperCase() === 'F' ? 'FEMALE' : value.trim().toUpperCase() === 'X' ? 'OTHER' : 'UNKNOWN';
        else if (tag === 'BIRT') p.birth = { date: null, dateText: null, place: null };
        else if (tag === 'DEAT') { p.death = { date: null, dateText: null, place: null }; p.deceased = true; }
        else if (tag === 'BURI') p.deceased = true;
        else if (tag === 'OCCU') p.occupation = value.trim().slice(0, 500) || null;
        else if (tag === 'NOTE') {
          if (!value.startsWith('@')) { p.notes.push(value); const i = p.notes.length - 1; lastValueTarget = { set: (v, conc) => { p.notes[i] = (p.notes[i] + (conc ? '' : '\n') + v).slice(0, 20000); } }; }
        } else if (tag === 'SOUR') {
          if (value.startsWith('@')) pendingSourceRefs.push({ person: p, xref: value.trim() });
          else if (value.trim()) p.sources.push(value.trim().slice(0, 300));
        } else if (tag === 'FAMC') p.famc.push({ fam: value.trim(), pedi: null });
        else if (!['FAMS', 'CHAN', 'RIN', 'UID', '_UID', 'OBJE', 'REFN', 'RESN'].includes(tag)) ignored.set(tag, (ignored.get(tag) ?? 0) + 1);
      } else if (level === 2) {
        const ev = path[1] === 'BIRT' ? p.birth : path[1] === 'DEAT' ? p.death : null;
        if (ev && tag === 'DATE') {
          ev.dateText = value.trim();
          ev.date = parseGedDate(value);
          if (!ev.date && value.trim()) issue('warning', 'unsupported_date', `Date "${value.trim()}" kept as text only`);
        } else if (ev && tag === 'PLAC') ev.place = value.trim().slice(0, 500) || null;
        else if (path[1] === 'FAMC' && tag === 'PEDI' && p.famc.length) p.famc[p.famc.length - 1]!.pedi = value.trim().toLowerCase();
        else if (path[1] === 'NAME' && tag === 'SURN' && !p.surname) p.surname = value.trim();
        else if ((path[1] === 'BIRT' || path[1] === 'DEAT') && tag === 'SOUR' && value.startsWith('@')) pendingSourceRefs.push({ person: p, xref: value.trim() });
      }
      continue;
    }
    if (rec.kind === 'FAM') {
      const f = rec.obj as GedFamily;
      if (level === 1) {
        if (tag === 'HUSB') f.husb = value.trim();
        else if (tag === 'WIFE') f.wife = value.trim();
        else if (tag === 'CHIL') f.children.push(value.trim());
        else if (tag === 'DIV') f.divorced = true;
      } else if (level === 2 && path[1] === 'MARR' && tag === 'DATE') f.marriage = value.trim().slice(0, 40);
    }
  }

  for (const r of pendingSourceRefs) {
    const t = sources.get(r.xref);
    if (t === undefined) { lineNo = r.person.line; issue('warning', 'unknown_source', `Source ${r.xref} not found`); }
    else if (t && !r.person.sources.includes(t)) r.person.sources.push(t);
  }
  out.ignoredTags = Object.fromEntries(ignored);
  const ids = new Set(out.persons.map(p => p.xref));
  for (const p of out.persons) {
    if (!p.fullName) { lineNo = p.line; issue('warning', 'missing_name', `${p.xref} has no name; imported as "(không rõ tên)"`); p.fullName = '(không rõ tên)'; }
  }
  for (const f of out.families) {
    lineNo = f.line;
    for (const ref of [f.husb, f.wife, ...f.children]) if (ref && !ids.has(ref)) issue('warning', 'missing_person', `${f.xref} refers to unknown ${ref}`);
    if (!f.husb && !f.wife) issue('warning', 'missing_parents', `${f.xref} has no parents; children are imported without parents`);
  }
  return out;
}

/** Normalised name for duplicate detection: case- and diacritics-insensitive (đ -> d). */
export function normName(s: string) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim();
}
