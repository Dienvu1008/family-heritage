# Changelog

## 0.1.0 (first release candidate)

### Added
- Domain core: Vietnamese lunar calendar (validated 1900-2100), memorial recurrence with explicit adjustments, structured historical dates, claim lifecycle, scoped delegable authorization.
- API: accounts with cookie sessions, CSRF protection, password reset/change, logout-all; clans, branches, persons, relationship graph with cycle prevention; grants with delegation, cascading revocation and admin handover; claims, sources, evidence and review; invitations (email/link/QR) and identity links; memorials, upcoming calendar and email reminders; graves with location privacy and relocation history; media archive; personal notes; GEDCOM export; append-only audit log; outbox mail worker.
- Web: Vietnamese PWA covering all of the above, accessible forms, status badges, tree view, map.
- Operations: Dockerfile, CI (typecheck, tests on PGlite and PostgreSQL 17, E2E, audit), CodeQL, Dependabot, release workflow, backup/restore drill, benchmark.

### Multi-platform preparation
- New shared packages `@fh/contracts` (request schemas used by the server, response types, error codes, API version) and `@fh/client` (typed API client with cookie and bearer auth, platform capability interfaces, Vietnamese text, tree layout, permission hints). Shared packages compile without DOM/Node typings.
- `GET /meta` for client compatibility checks.
- Web app uses the shared client; device APIs isolated in `apps/web/src/platform.ts`.
- Email input is trimmed before validation (spaces added by mobile keyboards).

### Security review fixes
- Email verification; grants by email and email-restricted invitations require a verified address.
- Delegated grants cannot outlive their issuer; optional cascade when revoking an administrator.
- OFFICIAL relationships require review rights; parentage needs edit rights on the child's branch; generic conflict errors for branch-scoped users.
- Delivered mail bodies blanked; per-account reset throttle; CRLF stripped from subjects; proxy trust limited to one hop.
- Sources filtered by visibility; uploads authenticated before body parsing; review queue filtered in SQL; audit pagination; unique-constraint races return 409; evidence on official claims needs review.

### Fixed during development (with regression tests)
- Lunar conversion returned day 0 near some month boundaries (2054-05-07, 2062-04-09).
- Revoking a founding administrator cascaded to co-administrators.
- Creators kept access to shared records and media after they moved outside their scope.
- Ancestry cycle check stopped after 500 generations.
- Concurrent startup could run migrations twice.
