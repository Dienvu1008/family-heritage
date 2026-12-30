# GEDCOM import

Code: `apps/api/src/gedcom/parse.ts` (reader), `apps/api/src/gedcom/import.ts` (analysis and commit), `apps/api/src/routes/imports.ts` (HTTP). Tests and fixtures: `apps/api/test/gedcom.test.ts`, `apps/api/test/fixtures/gedcom/`.

## Supported input
| | Supported | Not supported |
|---|---|---|
| Versions | GEDCOM 5.5, 5.5.1 (lineage-linked); common subset of 7.0 (same core tags) | 7.0-only structures (e.g. `SNOTE`, extension schemas) are ignored |
| Encodings | UTF-8 (with/without BOM), UTF-16 LE/BE with BOM, ASCII | ANSEL (clear error: re-export as UTF-8) |
| Records | `INDI` (NAME, SEX, BIRT/DEAT DATE+PLAC, BURI, OCCU, NOTE+CONT/CONC, SOUR), `FAM` (HUSB, WIFE, CHIL, MARR DATE, DIV), `SOUR` (TITL), `FAMC.PEDI` | `OBJE` media, `REPO`, `SUBM`, custom `_` tags (counted as ignored) |
| Dates | Gregorian `[day] [MON] year` with `ABT/EST/CAL/BEF/AFT/BET…AND/FROM…TO` | Julian/Hebrew/French calendars, free-text dates → kept only in the report, not as facts |
| Size | up to 20 MB and 50 000 individuals | |

Names: GEDCOM `Văn An /Nguyễn/` is stored family-name-first as `Nguyễn Văn An`.

## Workflow
1. **Upload** `POST /clans/:id/imports?branchId=&filename=` (raw file; needs `person.edit` in the target branch). Nothing is written to the family tree. The response is a report: counts, errors and warnings with line numbers, ignored tags, probable duplicates inside the file (same diacritics-insensitive name + birth year), and **matches** with existing persons the importer can see (`strong`: same name and birth year; `possible`: same name, a year missing).
2. **Decide** for each record: `NEW` (default), `SKIP`, or `{ mergeInto: <existing person id> }`.
3. **Commit** `POST /clans/:id/imports/:batchId/commit { decisions }`. Authority is re-checked; the clan relationship lock is held.
4. Or **discard** `POST …/discard`. Batches are visible only to their creator.

## What a commit writes
- New persons: shared records in the target branch, tagged with `import_batch_id` and the original `import_ref` (e.g. `@I12@`).
- Facts: **PROPOSED** claims with `origin = IMPORT`, confidence REPORTED, linked as evidence to a source "Tệp GEDCOM: <name>" (with SHA-256 and date) and to each cited GEDCOM source title. They appear in the review queue; nothing is official until a reviewer approves it.
- Merged persons: only new proposals; values identical to an existing official or proposed claim are skipped; a different value becomes a competing proposal, shown as **DISPUTED**. Official facts are never overwritten.
- GEDCOM notes: shared notes on the person.
- Relationships: certainty REPORTED. Adoption/foster from `PEDI`. More than two birth parents → extra links typed "unknown". Every parent link is checked against the **whole clan graph plus the file**; links that would make someone their own ancestor are skipped and counted.
- One audit entry `import.commit` with counts.

## Limits
- No undo of a committed import yet (persons can be moved/edited; claims follow the normal lifecycle). Planned: "revert batch" for persons with no later changes.
- Duplicate detection is name + birth year only; a reviewer remains responsible for merging.
- Measured: 3000 persons / 2999 links imported in one commit within the test limit on a slow laptop (PGlite); batched inserts (1000 rows per statement).
