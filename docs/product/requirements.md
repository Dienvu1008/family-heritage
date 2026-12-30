# Product requirements

## Vision
A reliable digital heritage system that preserves family history across generations with strict governance, privacy, integrity and traceability. Vietnamese first (language, lunar calendar, clan/branch structure, giỗ), extensible to other traditions.

## Personas
- **Clan administrator (Trưởng họ / ban liên lạc)**: sets up the clan, branches, delegates authority, approves official records.
- **Branch manager (Trưởng chi)**: manages one branch subtree: members, reviews, invitations.
- **Editor**: enters persons and relationships for a branch.
- **Contributor / ordinary member**: proposes information, keeps private research, attends memorials.
- **Viewer (often elderly relatives)**: reads the tree, memorial calendar, grave locations. Needs large text and simple navigation.

## Functional requirements (status: ✅ implemented, ◐ partial, ☐ planned)
| ID | Requirement | Status |
|---|---|---|
| F1 | Multiple independent clans; users in several clans with different roles | ✅ |
| F2 | Branch hierarchy | ✅ create; ☐ rename/move/merge |
| F3 | Person ≠ account; optional verified identity link | ✅ |
| F4 | Relationship graph: biological/adoptive/step/foster parents, multiple marriages, uncertain/disputed edges, no self or ancestry cycles | ✅ |
| F5 | Tree views as projections (ancestors/descendants), relationship navigation, search | ✅ ◐ branch-filtered tree view |
| F6 | Scoped, delegable RBAC with revocation, expiry, audit, no escalation | ✅ |
| F7 | Invitations: email, link, QR; expiry, revocation, decline, idempotent acceptance, scope checks; optional person linking; device contact picker | ✅ (phone/SMS ☐) |
| F8 | Fact/Claim/Evidence with confidence, sources, review, supersession, full history | ✅ (evidence attachments via sources → media) |
| F9 | Personal / shared / proposed / official data boundaries | ✅ |
| F10 | Lunar calendar: conversion, leap months, memorial dates with explicit policies, upcoming calendar, email reminders | ✅ |
| F11 | Graves: GPS, accuracy, privacy levels, relocation history, map, directions | ✅ (photos via media linked to persons ◐) |
| F12 | Media archive with access control, validation, limits | ✅ (thumbnails ☐, OCR ☐) |
| F13 | Audit trail for important operations | ✅ |
| F14 | GEDCOM export (safe) | ✅; import ☐ |
| F15 | Account recovery, session management | ✅ (MFA ☐) |
| F16 | Offline | ◐ app shell only (offline.md) |
| F17 | AI assistance | ☐ extension point only (`origin='AI'` claims go through review) |

## Non-functional requirements
- Security and privacy by default (threat-model.md, privacy-model.md); authorization server-side only.
- Integrity: invariants enforced in the database where possible (invariants.md).
- Accessibility: 18 px base font, 44 px targets, labelled controls, keyboard focus, confirmation for destructive actions, plain Vietnamese errors.
- Performance objectives: capacity.md.
- Operability: single container, env configuration, automatic migrations, backup drill.

## MVP boundary (this release)
Everything marked ✅ above. Explicitly out of scope: native mobile apps (the PWA works on phones), GEDCOM import, OCR/AI, MFA, SMS invitations, full offline editing, S3 adapter, multi-language UI (strings are centralised in labels.ts/api.ts for later i18n).

## Assumptions
- Families accept email + password accounts; external identity providers can be added later.
- One clan's data fits comfortably in one PostgreSQL database (capacity.md).
- Clans decide internally who is administrator; the platform does not arbitrate disputes, it records them (DISPUTED claims and relationships).
