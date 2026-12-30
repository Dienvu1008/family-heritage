# ADR 0001: Technology stack

Status: accepted (updated after implementation)

## Decision
- TypeScript end to end, npm workspaces: `packages/core` (pure domain), `apps/api`, `apps/web`.
- Backend: Fastify 5 modular monolith; zod validation; helmet (strict CSP), rate limiting.
- Database: PostgreSQL in production (`pg`), PGlite (PostgreSQL compiled to WASM) for development and tests, so tests run real SQL, triggers and constraints without Docker. CI also runs the suite on PostgreSQL 17.
- Web: React 19 + Vite, installable PWA, Vietnamese UI, hand-written hash router, Leaflet maps, `qrcode` for invitation QR codes.
- Auth: own email/password (Node scrypt) with server-side sessions (ADR 0006).
- Mail: transactional outbox + worker (nodemailer SMTP).

## Alternatives considered
- **Flutter**: good for native apps, but web output is heavier, no code sharing with the TypeScript domain core, and the project needs a web app first (sharing links, elderly users on any device). The API is client-agnostic; a Flutter app can be added later.
- **.NET / Java backends**: fine, but split languages between core and web.
- **Graph database (Neo4j)**: rejected; see architecture overview (no performance need, loses relational constraints and transactions with the rest of the data).
- **Microservices**: rejected; no team-size or scaling driver.
- **External auth (Auth0, Firebase, Keycloak)**: deferred; requires credentials/infrastructure; OIDC can be added without changing the session model.

## Licences
All runtime dependencies are MIT, MIT-0, BSD-2, ISC or Apache-2.0 (checked at installation; `npm ls` for the full tree).
