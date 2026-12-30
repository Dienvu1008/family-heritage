/**
 * Offline viewing cache shared by all clients (docs/architecture/offline.md).
 *
 * Rules enforced here (the server enforces what goes into a snapshot):
 *  - Data is shown only before its lease expires, measured on server time (clock offset from the
 *    snapshot), never extended locally. Expired snapshots are deleted.
 *  - On reconnect `revalidate()` asks the server; REVOKED or EXPIRED snapshots are deleted.
 *  - `clearAll()` runs on logout and on any 401.
 *  - Storage must be encrypted at rest by the platform (`EncryptedStore`): WebCrypto + IndexedDB on the
 *    web, expo-secure-store/SQLCipher on mobile, OS keyring + encrypted file on desktop.
 */
import type { ApiClient } from './http.js';

export interface EncryptedStore {
  put(key: string, value: string): Promise<void>;
  get(key: string): Promise<string | null>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

export interface OfflineLease { id: string; clanId: string; branchId: string | null; issuedAt: string; expiresAt: string; serverTime: string }
export interface OfflineSnapshot { lease: OfflineLease; data: any; /** serverTime - deviceTime at download (ms). */ clockOffsetMs: number; savedAt: string }

const PREFIX = 'fh.offline.';

export function offlineCache(store: EncryptedStore, api: Pick<ApiClient, 'request'>, deviceNow: () => Date = () => new Date()) {
  const serverNow = (s: OfflineSnapshot) => deviceNow().getTime() + s.clockOffsetMs;
  const expired = (s: OfflineSnapshot) => serverNow(s) >= new Date(s.lease.expiresAt).getTime();

  async function all(): Promise<OfflineSnapshot[]> {
    const out: OfflineSnapshot[] = [];
    for (const k of await store.keys()) {
      if (!k.startsWith(PREFIX)) continue;
      const v = await store.get(k);
      if (v) out.push(JSON.parse(v));
    }
    return out;
  }

  return {
    async download(clanId: string, branchId: string | null) {
      const q = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
      const before = deviceNow().getTime();
      const r = await api.request<{ lease: OfflineLease; data: any }>('GET', `/clans/${encodeURIComponent(clanId)}/offline-snapshot${q}`);
      const snap: OfflineSnapshot = { ...r, clockOffsetMs: new Date(r.lease.serverTime).getTime() - before, savedAt: deviceNow().toISOString() };
      await store.put(PREFIX + r.lease.id, JSON.stringify(snap));
      return snap.lease;
    },
    /** Snapshots still within their lease; expired ones are deleted as a side effect. */
    async list(): Promise<Array<{ lease: OfflineLease; clanName: string; branchName: string | null; persons: number; expiresInMs: number }>> {
      const out = [];
      for (const s of await all()) {
        if (expired(s)) { await store.delete(PREFIX + s.lease.id); continue; }
        out.push({ lease: s.lease, clanName: s.data.clanName, branchName: s.data.branchName, persons: s.data.persons.length, expiresInMs: new Date(s.lease.expiresAt).getTime() - serverNow(s) });
      }
      return out;
    },
    async get(leaseId: string): Promise<OfflineSnapshot | null> {
      const v = await store.get(PREFIX + leaseId);
      if (!v) return null;
      const s: OfflineSnapshot = JSON.parse(v);
      if (expired(s)) { await store.delete(PREFIX + leaseId); return null; }
      return s;
    },
    /** Call when online. Deletes snapshots the server no longer authorises. Returns deleted lease ids. */
    async revalidate(): Promise<string[]> {
      const snaps = await all();
      if (!snaps.length) return [];
      const r = await api.request<{ leases: Array<{ id: string; status: string }> }>('POST', '/offline/leases/check', { leaseIds: snaps.map(s => s.lease.id) });
      const removed: string[] = [];
      for (const l of r.leases) if (l.status !== 'VALID') { await store.delete(PREFIX + l.id); removed.push(l.id); }
      return removed;
    },
    async remove(leaseId: string) {
      await store.delete(PREFIX + leaseId);
      await api.request('POST', `/offline/leases/${encodeURIComponent(leaseId)}/release`).catch(() => undefined);
    },
    /** Logout / 401: wipe everything. */
    async clearAll() { for (const k of await store.keys()) if (k.startsWith(PREFIX)) await store.delete(k); },
  };
}
export type OfflineCache = ReturnType<typeof offlineCache>;

/** In-memory EncryptedStore for tests (not encrypted; never use in an app). */
export function memoryEncryptedStore(): EncryptedStore {
  const m = new Map<string, string>();
  return { put: async (k, v) => { m.set(k, v); }, get: async k => m.get(k) ?? null, delete: async k => { m.delete(k); }, keys: async () => [...m.keys()] };
}
