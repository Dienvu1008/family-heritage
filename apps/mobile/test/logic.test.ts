import { describe, expect, it } from 'vitest';
import { memoryStore, type FetchLike } from '@fh/client';
import { checkServer, inviteTokenFrom, nativeClient, normaliseServerUrl, reminderSchedule, TOKEN_KEY } from '../src/logic';

describe('mobile app logic', () => {
  it('accepts only https server URLs (http only for development)', () => {
    expect(normaliseServerUrl('https://giapha.example.vn/')).toBe('https://giapha.example.vn');
    expect(normaliseServerUrl('http://giapha.example.vn')).toBeNull();
    expect(normaliseServerUrl('http://192.168.1.10:3000', true)).toBe('http://192.168.1.10:3000');
    expect(normaliseServerUrl('not a url')).toBeNull();
  });

  it('reads invitation tokens from deep links, web links and bare tokens', () => {
    const t = 'A'.repeat(43);
    expect(inviteTokenFrom(`giapha://invite/${t}`)).toBe(t);
    expect(inviteTokenFrom(`https://giapha.example.vn/#/invite/${t}`)).toBe(t);
    expect(inviteTokenFrom(t)).toBe(t);
    expect(inviteTokenFrom('https://evil.example/#/reset/abc')).toBeNull();
  });

  it('stores the session token securely after login and removes it on 401', async () => {
    const secure = memoryStore();
    const replies = [{ status: 200, body: { session: 'bearer', token: 'device-token', expiresAt: 'x' } }, { status: 401, body: { error: 'unauthenticated' } }];
    const fetch: FetchLike = async (_u, init) => {
      if (replies.length === 1) expect(init.headers.authorization).toBe('Bearer device-token');
      const r = replies.shift()!;
      return { status: r.status, ok: r.status < 400, headers: { get: () => 'application/json' }, json: async () => r.body, text: async () => '' };
    };
    let out = 0;
    const api = nativeClient({ baseUrl: 'https://x', fetch, secure, clientId: 'android/0.1.0', onSignedOut: () => { out++; } });
    await api.auth.login({ email: 'a@b.vn', password: 'p' });
    expect(await secure.get(TOKEN_KEY)).toBe('device-token');
    await api.auth.me().catch(() => undefined);
    expect(await secure.get(TOKEN_KEY)).toBeNull();
    expect(out).toBe(1);
  });

  it('detects incompatible or unreachable servers', async () => {
    const mk = (meta: unknown, ok = true): FetchLike => async () => ({ status: ok ? 200 : 426, ok, headers: { get: () => 'application/json' }, json: async () => meta, text: async () => '' });
    const s = memoryStore();
    const c = (f: FetchLike) => nativeClient({ baseUrl: 'https://x', fetch: f, secure: s, clientId: 't', onSignedOut: () => undefined });
    expect(await checkServer(c(mk({ apiVersion: '1', minClientApiVersion: '1' })))).toEqual({ ok: true });
    expect(await checkServer(c(mk({ apiVersion: '3', minClientApiVersion: '2' })))).toEqual({ ok: false, reason: 'upgrade_required' });
    expect(await checkServer(c(mk({ error: 'client_upgrade_required' }, false)))).toEqual({ ok: false, reason: 'upgrade_required' });
    expect(await checkServer(c(async () => { throw new Error('offline'); }))).toEqual({ ok: false, reason: 'unreachable' });
  });

  it('schedules memorial reminders ahead of time and skips past ones', () => {
    const now = new Date(2026, 11, 30, 12);
    const s = reminderSchedule([
      { memorialId: 'm1', personName: 'Cụ Tổ', solarDate: '2027-01-10', lunar: { day: 3, month: 12, leap: false } },
      { memorialId: 'm2', personName: 'Bà', solarDate: '2026-12-31', lunar: { day: 1, month: 1, leap: false } },
    ], 3, now);
    expect(s).toHaveLength(1);
    expect(s[0]!.at).toEqual(new Date(2027, 0, 7, 8));
    expect(s[0]!.body).toContain('3/12 âm lịch');
  });
});
