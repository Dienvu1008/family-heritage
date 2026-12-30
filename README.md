# Family Heritage

Collaborative genealogy and digital heritage platform for families and clans (Vietnamese-first, extensible).

Status: early development. See [docs/planning/roadmap.md](docs/planning/roadmap.md) and [docs/planning/execution-log.md](docs/planning/execution-log.md).

## Layout
- `packages/core` pure domain logic (lunar calendar, scoped authorization). No I/O.
- `apps/api` Fastify API + PostgreSQL schema (PGlite for dev/test).
- `docs/` architecture, domain, governance, security, decisions.

## Develop
Requires Node 22+.
```
npm install
npm run typecheck
npm test
```
