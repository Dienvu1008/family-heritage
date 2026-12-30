# Roadmap and status

| Phase | Status | Evidence |
|---|---|---|
| 0 Assessment | done | planning/baseline.md |
| 1 Research & product | done | product/requirements.md, research/research.md, planning/capacity.md |
| 2 Architecture & domain | done | architecture/overview.md, domain/*, governance/authorization.md, ADR 0001-0007 |
| 3 Foundation | done | migrations 001-003, auth, tenant isolation, CI green on PGlite + PostgreSQL 17 |
| 4 Core genealogy | done | persons, relationships, branches, search, tree view (API + web + E2E) |
| 5 Governance & collaboration | done | grants, delegation, invitations, identity links, audit, claims review |
| 6 Privacy & historical records | done | personal/shared/proposed/official, evidence; leak tests (invariants PR-1…PR-6) |
| 7 Memorial & geographic | done | lunar calendar, memorials, reminders, graves, map, location privacy |
| 8 Media & archive | done | storage boundary, validation, access control; thumbnails/OCR planned |
| 9 Quality & optimisation | done | 121 unit/integration tests, 2 E2E flows, benchmark, CodeQL, backup drill, independent security review with all findings fixed or documented |
| 10 Release preparation | done except owner decisions | Dockerfile, release workflow with container smoke test, pre-release v0.1.0-rc.4 produced from CI, deployment docs, release checklist |

## Open decisions for the repository owner
1. **Licence** (MIT / Apache-2.0 / AGPL / proprietary). Not chosen on the owner's behalf.
2. **Production hosting and SMTP provider** (credentials).
3. **Tile provider** for maps if traffic exceeds the OSM tile usage policy.

## Prioritised backlog (known gaps, none critical)
| Priority | Item | Why |
|---|---|---|
| P1 | Shared rate-limit store (Redis) for multi-instance deployments | In-memory limits are per process |
| P1 | MFA (TOTP/WebAuthn) for administrators | Admin accounts control official records |
| P2 | Per-clan four-eyes rule (no self-approval) and two-admin approval for removing administrators | Separation of duties (threat model residual risks) |
| P1 | S3-compatible storage adapter | Multi-instance media storage |
| P1 | Data-subject request tooling: account deletion, redaction of a living person's data with audit tombstone | Legal obligations (privacy-model.md) |
| P2 | GEDCOM import (into PERSONAL/PROPOSED, reviewed) | Onboarding existing trees |
| P2 | Branch rename/move/merge; branch-filtered tree and printable gia phả (PDF) | Clan workflows |
| P2 | Diacritic-insensitive search (`unaccent`, `pg_trgm`) | Vietnamese names typed without accents |
| P2 | Thumbnails (sharp) and malware scanning | Large archives |
| P2 | Evidence on relationships (same model as claims) | Parentage disputes |
| P2 | Offline download of a branch (design in offline.md) | Grave visits without coverage |
| P3 | OCR / AI extraction producing `origin='AI'` PROPOSED claims | Scanned gia phả books |
| P3 | Phone/SMS invitations, OIDC (Google/Zalo) login | Reach elderly members |
| P3 | Media soft-delete purge job and retention policy configuration | Storage hygiene |
| P3 | Per-clan effective-grant cache | Only if clans reach thousands of grants |
| P3 | i18n (English UI): add `packages/client/src/i18n/en.ts` with the same exports | International users |
| P3 | Mobile app (`apps/mobile`, Expo) and desktop app (`apps/desktop`, Tauri) per docs/architecture/multi-platform.md | Store distribution; only a Platform adapter and screens are needed |
