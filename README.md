# Family Heritage · Gia Phả

Collaborative genealogy and digital heritage platform for Vietnamese families and clans (extensible to other traditions). Several generations can preserve, verify and share family relationships, historical facts with sources, lunar memorial dates (ngày giỗ), grave locations, photos and documents, under scoped and delegated governance with strict privacy.

## Features
- Multiple independent clans; branch (chi) hierarchy; a person in the tree is not an account (optional verified identity link).
- Relationship graph: biological, adoptive, step and foster parents; multiple marriages; uncertain or disputed links; cycle prevention. Ancestor/descendant tree views.
- Scoped, delegable roles (clan admin, branch manager, editor, contributor, viewer) with no privilege escalation, cascading revocation, expiry and an append-only audit log.
- Invitations by email, link or QR code (single use, expiring, revocable; a QR never logs anyone in).
- Facts as claims with sources, confidence and review: conflicting claims coexist, official facts are superseded, never overwritten.
- Personal workspace (private records and notes invisible even to administrators), shared, proposed and official records.
- Vietnamese lunar calendar (validated 1900-2100), memorial calendar with explicit leap-month and short-month rules, email reminders.
- Graves with GPS, map, relocation history and location privacy (approximate for non-authorised users).
- Media archive (photos, documents, audio, video) with content validation and per-file access control.
- GEDCOM 5.5.1 export that never includes private records or living persons' details.
- Accessible Vietnamese web app (PWA): large text, labelled controls, clear status badges.
- Prepared for future Android, iOS, Windows and macOS clients: domain rules, API contracts and a client SDK are shared TypeScript packages with no browser or Node dependencies ([multi-platform assessment](docs/architecture/multi-platform.md)).

## Layout
| Path | Contents |
|---|---|
| `packages/core` | domain rules: authorization, lunar calendar, dates, claim lifecycle |
| `packages/contracts` | API contract: request schemas, response types, error codes, API version |
| `packages/client` | framework-free client SDK: typed API client, platform interfaces, Vietnamese text |
| `apps/api` | Fastify API + PostgreSQL migrations (authoritative for all clients) |
| `apps/web` | React web app / PWA |

## Quick start (development)
Requires Node.js 22+.
```
npm install
npm run dev:api      # API on http://127.0.0.1:3000 with an embedded database (PGlite)
npm run dev:web      # web on http://localhost:5173
```
Open http://localhost:5173, register, create a clan.

## Commands
| Command | Purpose |
|---|---|
| `npm run typecheck` | TypeScript (all packages) |
| `npm test` | unit + integration tests (real SQL on PGlite) |
| `TEST_DATABASE_URL=postgres://… npx vitest run apps/api` | integration tests on PostgreSQL |
| `npm run e2e` | browser end-to-end tests (Playwright; uses Edge locally, Chromium in CI) |
| `npm run build` | compile API and build the web client |
| `npm run bench` | performance benchmark on a 20 000-person clan |
| `npm run backup-drill` | pg_dump/pg_restore verification (needs PostgreSQL) |
| `docker build -t family-heritage .` | production image |

## Documentation
- Product: [requirements](docs/product/requirements.md) · [research](docs/research/research.md)
- Architecture: [overview](docs/architecture/overview.md) · [multi-platform](docs/architecture/multi-platform.md) · [offline](docs/architecture/offline.md) · [decisions](docs/decisions)
- Domain: [model, glossary, state machines](docs/domain/domain-model.md) · [invariants](docs/domain/invariants.md) · [lunar calendar](docs/domain/lunar-calendar.md)
- Governance: [authorization](docs/governance/authorization.md)
- Security: [threat model](docs/security/threat-model.md) · [privacy model](docs/security/privacy-model.md) · [SECURITY.md](SECURITY.md)
- [API](docs/api/README.md) · [database](docs/database/schema.md) · [testing](docs/testing/strategy.md)
- Operations: [deployment](docs/deployment/README.md) · [backup & restore](docs/operations/backup-restore.md) · [capacity](docs/planning/capacity.md)
- Planning: [roadmap](docs/planning/roadmap.md) · [execution log](docs/planning/execution-log.md) · [release checklist](docs/planning/release-checklist.md) · [CHANGELOG](CHANGELOG.md)

## Licence
No licence file has been chosen yet: all rights reserved by the repository owner until one is added (see roadmap).
