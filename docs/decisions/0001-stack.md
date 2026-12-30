# ADR 0001: Technology stack

Status: accepted

## Decision
TypeScript everywhere. Backend: Fastify 5 modular monolith. Database: PostgreSQL (production), PGlite (dev/test). Domain core in a pure package shared by API and web. Web client: React + Vite PWA (added in a later phase). Authentication: own email/password with scrypt (Node `crypto`, not custom crypto) and opaque server-side sessions.

## Alternatives
- Flutter: strong mobile story, but weaker web SEO/sharing, no code sharing with the domain core, and the environment has no emulator. Revisit for native apps; the API is client-agnostic.
- .NET: fine, but splits the language between core and web; the core must run in the browser for offline validation.
- Graph database: rejected. Genealogy graphs are small (see sizing) and recursive CTEs in PostgreSQL handle ancestor/descendant queries with strong consistency and constraints.
- Microservices: rejected; no concurrency or team-size driver.
- External auth provider: deferred. Credentials are unavailable; an OIDC boundary will be added without changing the session model.

## Consequences
Single deployable, transactional integrity, one language. PGlite parity risk is mitigated by running the integration suite against real PostgreSQL in CI (service container).
