# Test strategy

| Layer | Tool | Where | What it proves |
|---|---|---|---|
| Unit (domain) | Vitest | packages/core/test | lunar calendar vs published reference dates and a 1900-2100 round trip; memorial adjustments; historical date validation; claim state machine; authorization (scope, delegation, escalation, cascade, handover, forged/cyclic chains) |
| Integration (API + real SQL) | Vitest + Fastify inject + PGlite | apps/api/test | every governance, privacy, tenant-isolation, invitation, claims, memorial, grave, media, export rule against a real PostgreSQL engine (no mocks) |
| Integration on PostgreSQL 17 | same suite, `TEST_DATABASE_URL` | CI `postgres` job | parity with production, real concurrency (pool), advisory locks |
| Backup / restore drill | scripts/backup-drill.ts | CI `postgres` job | pg_dump → pg_restore → table fingerprints equal, triggers intact, app logs in on the restored copy |
| End to end (browser) | Playwright | e2e/ | clan creation, persons, relationship, official lunar fact, memorial, tree, invitation via link/QR, contributor proposal and approval, private note isolation, revocation, grave location |
| Security | in the suites above | | IDOR, cross-tenant, privilege escalation (delegation and invitation), CSRF, session revocation, account enumeration, unsafe uploads, private-data leakage via search/audit/export, SQL injection and LIKE-wildcard input |
| Performance | scripts/bench.ts | manual / release | latency on a 20 000-person clan (docs/planning/capacity.md) |
| Static | TypeScript strict, CodeQL (security-extended), npm audit, Dependabot | CI | |

Principles: tests assert behaviour through the public API; critical rules are additionally asserted at the database level (triggers, constraints) by attempting the forbidden write directly. No test mocks the database or authorization. Each test file creates its own users and clans, so files are independent and can run in parallel; the PGlite runner is capped at 2 workers to bound memory.

Run: `npm test` (unit + integration), `npm run e2e` (needs a Chromium/Edge), `npm run bench`, `npm run backup-drill` (needs PostgreSQL).

Findings of the independent security review each have a test in apps/api/test/review-fixes.test.ts. Regression tests added for defects found during development: lunar month-boundary bug (2054-05-07, 2062-04-09), founder handover cascade, owner visibility after a record moves, shared-media uploader access, cycle check depth cut-off, concurrent migration race.
