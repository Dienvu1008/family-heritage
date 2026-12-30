# Offline and synchronisation (ADR 0005)

## Decision
Online-first. The service worker caches the application shell (HTML, JS, CSS, icons) so the app opens and shows a clear message without network. Genealogy data is **not** cached or edited offline in this release.

## Why
| Concern | Full offline sync | Chosen |
|---|---|---|
| Revoked access | A device keeps data and believes old permissions until it syncs | Data is fetched per request; revocation is immediate |
| Private data on shared family devices | Persistent local copy of private notes | Nothing persists beyond the HTTP session |
| Concurrent edits | Needs conflict detection for persons, claims, relationships, cycle checks | Server serialises writes; claims model already handles competing values |
| Complexity | CRDT/oplog, per-record versioning, sync API, re-authorisation on sync | None |

The real offline need is visiting graves in rural areas with poor coverage. Planned next step (not implemented): an explicit "download for offline" of a chosen branch's *shared* records and grave locations the user may see, stored encrypted in IndexedDB with a short expiry (e.g. 7 days), deleted on logout, and refreshed on reconnect. Offline edits would be queued as **PERSONAL claims** and submitted on reconnect through the normal review workflow, so the server re-checks authority and nothing official changes offline. Server-side, every queued write is re-authorised at sync time, never trusting cached permissions.
