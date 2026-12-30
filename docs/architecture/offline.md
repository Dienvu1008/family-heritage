# Offline viewing (ADR 0005, updated)

## What is implemented
- **Server**: `GET /clans/:id/offline-snapshot?branchId=` returns a read-only snapshot of one branch subtree (or the clan) and records an **offline lease** bound to the current session, valid **72 hours**. `POST /offline/leases/check` re-evaluates each lease against current grants and session state; `POST /offline/leases/:id/release` ends one.
- **Client SDK** (`packages/client/src/offline.ts`): `offlineCache(store, api)` with `download`, `list`, `get`, `revalidate`, `remove`, `clearAll`. Storage is an injected `EncryptedStore`.
- **Web**: encrypted IndexedDB store (AES-GCM, non-extractable WebCrypto key) and an offline viewer page.
- Tests: `apps/api/test/offline.test.ts`.

## Policies
| Question | Policy |
|---|---|
| What may be cached | Shared persons in the requested scope that the user can read; relationships between them; **official** facts only; memorial dates; graves with the precision the user may see. |
| Never cached | Personal records (anyone's, including the user's own), notes, proposed/rejected claims, media files, exact coordinates without `grave.read_exact`, audit data, other branches. |
| Expiry | 72 h after download, measured with the server clock offset captured at download; the device cannot extend it. Expired data is deleted when the app next reads it. |
| Authentication | Downloading needs a valid session; the lease is tied to that session. |
| Reconnection | The client calls `revalidate()`; leases that are expired, released, belong to a revoked session, or whose user lost read access are reported REVOKED/EXPIRED and deleted. |
| Revoked membership | Takes effect at the next reconnect **or** at lease expiry, whichever is first. **A device that stays offline keeps showing the snapshot until the lease expires.** The UI says so before downloading. |
| Account deletion / logout / 401 | Client wipes all snapshots (`clearAll`); the server revokes the sessions and therefore the leases. |
| Device loss | Sign out the device from another device (revokes session and leases at next contact); worst case the data remains readable on the lost device for at most 72 h and only after unlocking the app/browser profile. |
| Encryption at rest | Web: AES-GCM with a non-extractable key in IndexedDB (protects against copying the storage files, not against someone using the unlocked browser profile). Mobile: platform secure storage. |
| Conflicts | None: offline mode is read-only. Offline editing is not implemented (see below). |
| Sensitive media | Not cached. |

## Not implemented (deliberately)
Offline editing. When added, edits must be queued as PERSONAL claims and submitted through the normal review workflow on reconnect, with every write re-authorised by the server.
