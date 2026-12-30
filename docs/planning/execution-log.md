# Execution log

Persistent log so work can resume after an interruption. Newest last.

## Session 1
1. **Baseline.** Empty workspace; created public repo Dienvu1008/family-heritage. Tooling: Node 24, Docker installed but daemon not running, no local PostgreSQL → PGlite for dev/tests, PostgreSQL 17 in CI.
2. **Core.** Lunar calendar + tests (found/fixed month-boundary defect), scoped authorization + tests.
3. **Foundation API.** Schema 001, sessions, clans, branches, persons, relationships, grants, audit. Found and fixed: founder handover cascade (temporal anchoring of CLAN_ADMIN grants), lockfile out of sync, truncated npm extraction of fastify (reinstalled; integrity checked by file counts against registry metadata for every key package).
4. **Heritage features.** Migration 002: claims/evidence, invitations, identity links, memorials/reminders, graves, media, notes, outbox; GEDCOM export.
5. **Environment issue.** Windows PowerShell 5 `Get-Content/Set-Content` re-encoded UTF-8 files and replaced Vietnamese characters with `?`. Repaired with a UTF-8 aware script and an encoding scan; since then files are written only with UTF-8 safe tools. Tests run via `cmd /c ... > log` because direct output piping was unreliable in this shell.
6. **Auth hardening.** HttpOnly SameSite cookie + CSRF header, password reset/change, logout-all (migration 003).
7. **Web client** (React/Vite, Vietnamese). Accessibility fix: all form controls nested in labels (codemod). Browser E2E with Playwright (Edge locally).
8. **Self-review fixes:** owner visibility leak after a record moves (persons and media), cycle check depth cut-off (now unbounded and linear), migration race under concurrent start (advisory lock), CI build order for tsx scripts.
9. **CI**: verify, postgres (+ backup drill: 25 tables identical, restore 0.7 s), e2e on Chromium, CodeQL, release workflow, Dockerfile. Merged Dependabot action bumps.
10. **Benchmark** on a 20 000-person clan: all objectives met (capacity.md).
11. **Docs** written to match the implementation (invariants with tests, threat/privacy model with verified legal references, API, schema, ops).

12. **Outbox mail worker** (nodemailer SMTP, retries, SKIP LOCKED).
13. **Independent security review** (fresh-context reviewer): 13 findings, no critical. All fixed with regression tests (apps/api/test/review-fixes.test.ts) or documented as accepted risks in the threat model. Added email verification (migration 004).

## Next steps if resumed
See the prioritised backlog in roadmap.md. Owner decisions pending: licence, hosting/SMTP, tile provider.
