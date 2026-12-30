/**
 * Mobile app logic without React Native imports (unit-tested with vitest in apps/mobile/test).
 * Business rules stay in @fh/core and on the server; this file only handles app plumbing.
 */
import { createApiClient, isCompatible, type FetchLike, type KeyValueStore } from '@fh/client';
import { API_VERSION } from '@fh/contracts';

export const TOKEN_KEY = 'fh.session';
export const SERVER_KEY = 'fh.server';

/** Server URL rules: https only (http allowed for localhost/LAN development builds). */
export function normaliseServerUrl(input: string, allowHttp = false): string | null {
  const s = input.trim().replace(/\/+$/, '');
  try {
    const u = new URL(s);
    if (u.protocol === 'https:') return `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname}`;
    if (allowHttp && u.protocol === 'http:') return `${u.protocol}//${u.host}`;
    return null;
  } catch { return null; }
}

/**
 * Extracts an invitation token from a deep link or a pasted web link:
 *   giapha://invite/<token>, https://host/#/invite/<token>, or the bare token.
 */
export function inviteTokenFrom(input: string): string | null {
  const s = input.trim();
  const m = s.match(/(?:^giapha:\/\/invite\/|#\/invite\/)([A-Za-z0-9_-]{20,200})/) ?? s.match(/^([A-Za-z0-9_-]{40,200})$/);
  return m ? m[1]! : null;
}

export interface SecureStoreLike {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

/** KeyValueStore over expo-secure-store (Android Keystore / iOS Keychain). */
export function secureKeyValue(store: SecureStoreLike): KeyValueStore {
  return { get: k => store.getItemAsync(k), set: (k, v) => store.setItemAsync(k, v), remove: k => store.deleteItemAsync(k) };
}

/** API client for a native app: bearer token persisted in secure storage, cleared on logout or 401. */
export function nativeClient(opts: { baseUrl: string; fetch: FetchLike; secure: KeyValueStore; clientId: string; onSignedOut: () => void }) {
  return createApiClient({
    baseUrl: opts.baseUrl,
    fetch: opts.fetch,
    clientId: opts.clientId,
    auth: {
      kind: 'bearer',
      getToken: () => opts.secure.get(TOKEN_KEY),
      setToken: t => (t ? opts.secure.set(TOKEN_KEY, t) : opts.secure.remove(TOKEN_KEY)),
      onSignedOut: opts.onSignedOut,
    },
  });
}

export type Compatibility = { ok: true } | { ok: false; reason: 'upgrade_required' | 'server_too_old' | 'unreachable' };
export async function checkServer(api: ReturnType<typeof createApiClient>): Promise<Compatibility> {
  try {
    const m = await api.meta();
    if (isCompatible(m, API_VERSION)) return { ok: true };
    return { ok: false, reason: Number(m.minClientApiVersion) > Number(API_VERSION) ? 'upgrade_required' : 'server_too_old' };
  } catch (e: any) {
    if (e?.code === 'client_upgrade_required') return { ok: false, reason: 'upgrade_required' };
    return { ok: false, reason: 'unreachable' };
  }
}

/** Local memorial reminders: one notification per occurrence `daysBefore` days ahead, at 08:00 local time. */
export function reminderSchedule(upcoming: Array<{ memorialId: string; personName: string; solarDate: string; lunar: { day: number; month: number; leap: boolean } }>, daysBefore: number, now = new Date()) {
  return upcoming.flatMap(u => {
    const [y, m, d] = u.solarDate.split('-').map(Number) as [number, number, number];
    const at = new Date(y, m - 1, d - daysBefore, 8, 0, 0);
    if (at <= now) return [];
    return [{ id: `${u.memorialId}:${u.solarDate}`, at, title: `Sắp đến ngày giỗ ${u.personName}`,
      body: `Ngày ${u.lunar.day}/${u.lunar.month}${u.lunar.leap ? ' nhuận' : ''} âm lịch, tức ${d}/${m}/${y}.` }];
  });
}
