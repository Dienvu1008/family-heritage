# Client compatibility

## Version model
- `API_VERSION` (major only, currently `1`) and `MIN_CLIENT_API_VERSION` live in `packages/contracts/src/index.ts`.
- Every `@fh/client` request sends `X-FH-API-Version: <API_VERSION it was built with>`.
- `GET /meta` (public): `{ apiVersion, minClientApiVersion, capabilities[], authModes[], serverTime }`.

## Behaviour
| Situation | Server | Client |
|---|---|---|
| Client major = server major | normal | normal |
| Client major < `minClientApiVersion` | **426** `client_upgrade_required` on every request | show "please update" with store link |
| Client major > server `apiVersion` (server older) | normal (header ignored) | `isCompatible()` false → warn and use only listed `capabilities` |
| Header absent (scripts, old builds) | normal | – |

## Capabilities
Additive feature flags inside one API version, e.g. `sessions.devices`, `mfa.totp`, `ratelimit.shared`, `media.thumbnails`, `gedcom.import`, `offline.lease`, `account.deletion`. A client hides features whose capability is absent (e.g. talking to an older self-hosted server). The list in `CAPABILITIES` must only contain implemented features.

## Breaking-change policy
1. Within a major version: only add endpoints, optional request fields, response fields, error codes (declared in `ERROR_CODES`), capabilities.
2. A breaking change bumps `API_VERSION`; the server keeps serving the previous major for at least 6 months (store apps update slowly), then raises `MIN_CLIENT_API_VERSION`.
3. Changes to `packages/contracts` are reviewed as API changes (PR template).
4. `serverTime` lets clients detect large clock skew (TOTP, offline lease expiry).
