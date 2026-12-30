/**
 * Web EncryptedStore for offline snapshots: IndexedDB + AES-GCM (WebCrypto). The key is generated as
 * non-extractable and kept in IndexedDB, so copying the browser's storage files does not reveal the
 * data; it does not protect against someone using the unlocked browser profile (documented limit).
 */
import type { EncryptedStore } from '@fh/client';

const DB = 'fh-offline', STORE = 'kv', KEY_ID = '__key__';

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let keyPromise: Promise<CryptoKey> | null = null;
function key(): Promise<CryptoKey> {
  return (keyPromise ??= (async () => {
    const existing = await tx<CryptoKey | undefined>('readonly', s => s.get(KEY_ID));
    if (existing) return existing;
    const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await tx('readwrite', s => s.put(k, KEY_ID));
    return k;
  })());
}

export const webEncryptedStore: EncryptedStore = {
  async put(k, value) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(), new TextEncoder().encode(value));
    await tx('readwrite', s => s.put({ iv, ct }, k));
  },
  async get(k) {
    const v = await tx<{ iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer } | undefined>('readonly', s => s.get(k));
    if (!v) return null;
    try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: v.iv }, await key(), v.ct)); }
    catch { return null; }
  },
  async delete(k) { await tx('readwrite', s => s.delete(k)); },
  async keys() { return (await tx<IDBValidKey[]>('readonly', s => s.getAllKeys())).map(String).filter(k => k !== KEY_ID); },
};
