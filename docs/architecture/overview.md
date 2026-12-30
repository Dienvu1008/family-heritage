# Architecture overview

```
Browser (React PWA, Vietnamese UI)
   │  same-origin HTTPS, HttpOnly session cookie + X-FH-CSRF
   ▼
Fastify API (modular monolith, Node 22+)          jobs CLI (cron): reminders, migrations
   ├── kit: authentication, clan context, visibility predicate, audit
   ├── routes: core (auth, clans, branches, persons, relationships, grants, audit)
   │           claims · invitations · memorials · graves · media · notes · export
   ├── @fh/core (pure): authz, lunar calendar, historical dates, claim lifecycle
   ├── Storage interface ── LocalStorage (dev / single node) | S3-compatible (planned adapter)
   └── Mailer interface ── outbox table (worker delivers; SMTP adapter planned)
   ▼
PostgreSQL 17 (production) / PGlite (embedded WASM PostgreSQL for dev & tests)
```

## Decisions (see docs/decisions)
- **Modular monolith** (ADR 0001): one deployable, one transactional database. Workloads are small (capacity.md); consistency of governance and facts matters more than independent scaling.
- **Relational graph** (ADR 0001): persons + typed edges; recursive CTEs for ancestors/descendants and cycle detection. A graph database was rejected: it would split transactions and lose FK/CHECK guarantees, with no performance need (bench: 10 000-ancestor cycle check ≈ 90 ms on PGlite).
- **Authorization as a pure function** (ADR 0002) evaluated per request from database state.
- **Fact/Claim/Evidence** (ADR 0003): claims carry value, confidence, status, origin; evidence links sources.
- **Audit log, not event sourcing** (ADR 0004): append-only audit table + immutable claims give history where it matters without rebuilding state from events.
- **Online-first with shell-only offline** (ADR 0005, offline.md).
- **Cookie sessions** (ADR 0006).
- **OpenStreetMap + Leaflet** (ADR 0007), provider configurable.
- **Shared TypeScript packages for future mobile/desktop clients** (ADR 0008, multi-platform.md).

## Request flow (example: approve a claim)
1. `authenticate` resolves the session (cookie or bearer); writes via cookie must carry `X-FH-CSRF`.
2. `clanRequest` loads grants + branch tree of the clan in the URL, computes effective grants, returns 404 if the caller is not a member.
3. The route loads the claim with `FOR UPDATE`, checks the person is visible and the caller has `claim.review` on the person's branch.
4. In one transaction: previous OFFICIAL → SUPERSEDED (linked), claim → OFFICIAL, review row with reason, person display cache update, audit row. DB triggers and the partial unique index guard the result.

## Module boundaries
- `packages/core` has no I/O and is shared by API and all clients.
- `packages/contracts` holds the API contract (request schemas parsed by the server, response types, error codes, API version); `packages/client` holds the framework-free client SDK and platform capability interfaces. See [multi-platform.md](multi-platform.md) and ADR 0008. All three compile without DOM or Node typings.
- Route modules depend on `kit` only, not on each other (except shared date parsing from claims.ts).
- Every SQL statement is parameterised; identifiers are constants.

## Configuration
Environment variables only (docs/deployment/README.md). No secrets in the repository.
