# ADR 0008: Shared TypeScript packages for future multi-platform clients

Status: accepted

## Context
The product must later run on Android, iOS, Windows and macOS in addition to the web, without rewriting the backend or duplicating business rules, and without adopting frameworks only for theoretical portability.

## Decision
- Keep TypeScript. Split client-independent code into three packages compiled without DOM or Node typings (`tsconfig.shared.json`):
  - `@fh/core` (existing): domain rules.
  - `@fh/contracts` (new): request schemas used by the server to parse requests, response types, error codes, API version.
  - `@fh/client` (new): typed API client with injected `fetch` and two auth modes (cookie, bearer), `Platform` capability interfaces, Vietnamese text, UI-independent helpers.
- The web app consumes these packages; device APIs are confined to `apps/web/src/platform.ts`.
- `GET /meta` exposes API version compatibility for store-distributed clients.
- Future clients: Expo (React Native) for mobile, Tauri (or Electron) for desktop, PWA kept as the lightweight option. Assessment: docs/architecture/multi-platform.md.

## Rejected
- Rewriting the UI in a cross-platform framework now (React Native Web, Flutter, Ionic): no current need, high cost.
- OpenAPI code generation: the zod schemas already are the single source; generation can be added later (`zod` → JSON Schema) if non-TypeScript clients appear.
- A generic plugin/DI framework for platform services: one plain interface object is enough.

## Consequences
Server and clients share one definition of valid input and one list of error codes. A new client needs a `Platform` implementation and screens; no backend work. Shared packages cannot use browser or Node APIs (compile-time and test enforced).
