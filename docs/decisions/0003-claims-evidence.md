# ADR 0003: Fact / Claim / Evidence model

Status: accepted

## Context
Genealogical information conflicts (two books give different birth years), is often uncertain, and must not be overwritten silently.

## Decision
- Every fact is a **claim** `(person, field, value, confidence, status, origin, author)`. Sources are separate records linked by **evidence** rows. Reviews record reviewer, decision and mandatory reason.
- `confidence` (VERIFIED … UNKNOWN) expresses reliability; `status` (PERSONAL, PROPOSED, OFFICIAL, REJECTED, WITHDRAWN, SUPERSEDED) expresses governance. They are independent.
- At most one OFFICIAL claim per (person, field) (partial unique index). Approving a claim supersedes the previous one and links it. Claims are immutable after submission and never deleted (DB trigger).
- The `persons` row keeps only a display cache updated on approval.
- Reviewers may create-and-approve in one step; it still creates a claim and a review (traceable).

## Alternatives
- Versioned columns on persons (temporal tables): history yes, but no competing values or evidence.
- Full GEDCOM X-style event/role model: more expressive (events with multiple participants), heavier UI; can be added later by adding event claims.

## Consequences
Conflicts are first-class (DISPUTED state in facts). Relationship certainty uses a lighter mechanism (certainty field + audited changes) because relationships are edges, not fields; a future step can attach evidence to relationships the same way.
