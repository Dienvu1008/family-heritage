// Phase 5: offline snapshots with bounded leases.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiClient, memoryEncryptedStore, offlineCache, type FetchLike } from '@fh/client';
import { harness, type Harness } from './harness.js';

let h: Harness;
beforeAll(async () => { h = await harness(); });
afterAll(async () => { await h?.close(); });
const post = (t: string, url: string, body?: unknown) => h.call(t, 'POST', url, body ?? {});

const injectFetch = (): FetchLike => async (url, init) => {
  const res = await h.app.inject({ method: init.method as any, url, headers: init.headers, payload: init.body as any });
  return { status: res.statusCode, ok: res.statusCode < 400, headers: { get: (n: string) => (res.headers[n.toLowerCase()] as string) ?? null }, json: async () => JSON.parse(res.body), text: async () => res.body };
};

let n = 0;
async function world() {
  const k = ++n;
  const admin = await h.user(`off_admin${k}`), viewer = await h.user(`off_viewer${k}`);
  const clan = (await post(admin.token, '/clans', { name: 'Họ Ngoại Tuyến' })).json.id;
  const A = (await post(admin.token, `/clans/${clan}/branches`, { name: 'Chi A' })).json.id;
  const B = (await post(admin.token, `/clans/${clan}/branches`, { name: 'Chi B' })).json.id;
  const grant = (await post(admin.token, `/clans/${clan}/grants`, { subjectEmail: viewer.email, role: 'VIEWER', branchId: A })).json.id;
  const pa = (await post(admin.token, `/clans/${clan}/persons`, { fullName: 'Người chi A', branchId: A })).json.id;
  const pb = (await post(admin.token, `/clans/${clan}/persons`, { fullName: 'Người chi B', branchId: B })).json.id;
  await post(admin.token, `/clans/${clan}/persons/${pa}/claims`, { field: 'OCCUPATION', value: { text: 'Chính thức' }, approveReason: 'ok' });
  await post(admin.token, `/clans/${clan}/persons/${pa}/claims`, { field: 'BIRTH_PLACE', value: { text: 'Đang chờ duyệt' } });
  await post(viewer.token, `/clans/${clan}/persons`, { fullName: 'Riêng của viewer', branchId: A, state: 'PERSONAL' });
  await post(admin.token, `/clans/${clan}/persons`, { fullName: 'Riêng của admin', branchId: A, state: 'PERSONAL' });
  await post(admin.token, `/clans/${clan}/notes`, { body: 'ghi chú', personId: pa, visibility: 'SHARED' });
  await post(admin.token, `/clans/${clan}/graves`, { branchId: A, cemetery: 'Nghĩa trang', latitude: 21.028511, longitude: 105.804817, personIds: [pa] });
  return { admin, viewer, clan, A, B, grant, pa, pb };
}

describe('offline snapshots', () => {
  it('contain only what the user may see: branch scope, official facts, approximate locations; no personal data or notes', async () => {
    const w = await world();
    expect((await h.call(w.viewer.token, 'GET', `/clans/${w.clan}/offline-snapshot?branchId=${w.B}`)).status).toBe(403);
    const s = (await h.call(w.viewer.token, 'GET', `/clans/${w.clan}/offline-snapshot?branchId=${w.A}`)).json;
    const hours = (new Date(s.lease.expiresAt).getTime() - new Date(s.lease.issuedAt).getTime()) / 3600_000;
    expect(hours).toBe(72);
    expect(s.data.persons.map((p: any) => p.fullName)).toEqual(['Người chi A']);
    const json = JSON.stringify(s);
    for (const forbidden of ['Người chi B', 'Riêng của viewer', 'Riêng của admin', 'Đang chờ duyệt', 'ghi chú', '21.028511']) expect(json).not.toContain(forbidden);
    expect(s.data.facts).toEqual([expect.objectContaining({ field: 'OCCUPATION', value: { text: 'Chính thức' } })]);
    expect(s.data.graves[0].location).toMatchObject({ precision: 'APPROXIMATE' });
    // an editor gets exact coordinates
    const ed = await h.user('off_editor');
    await post(w.admin.token, `/clans/${w.clan}/grants`, { subjectEmail: ed.email, role: 'EDITOR', branchId: w.A });
    const se = (await h.call(ed.token, 'GET', `/clans/${w.clan}/offline-snapshot?branchId=${w.A}`)).json;
    expect(se.data.graves[0].location).toMatchObject({ precision: 'EXACT', latitude: 21.028511 });
  });

  it('client cache: revalidation deletes snapshots after revocation; expiry follows server time; logout clears everything', async () => {
    const w = await world();
    const store = memoryEncryptedStore();
    let device = Date.now();
    const api = createApiClient({ baseUrl: '', fetch: injectFetch(), auth: { kind: 'bearer', getToken: () => w.viewer.token } });
    const cache = offlineCache(store, api, () => new Date(device));
    const lease = await cache.download(w.clan, w.A);
    expect((await cache.list()).map(x => x.lease.id)).toEqual([lease.id]);
    expect(await cache.revalidate()).toEqual([]); // still authorised

    // Access revoked while the device was offline: data stays readable until reconnect…
    await post(w.admin.token, `/clans/${w.clan}/grants/${w.grant}/revoke`);
    expect(await cache.get(lease.id)).not.toBeNull();
    // …and is deleted as soon as the device revalidates.
    expect(await cache.revalidate()).toEqual([lease.id]);
    expect(await cache.get(lease.id)).toBeNull();
    expect(await store.keys()).toEqual([]);

    // Expiry without reconnecting: based on the server clock offset, not extendable by the device.
    const w2 = await world();
    const api2 = createApiClient({ baseUrl: '', fetch: injectFetch(), auth: { kind: 'bearer', getToken: () => w2.viewer.token } });
    const cache2 = offlineCache(store, api2, () => new Date(device));
    const l2 = await cache2.download(w2.clan, w2.A);
    device += 71 * 3600_000;
    expect(await cache2.get(l2.id)).not.toBeNull();
    device += 2 * 3600_000;
    expect(await cache2.get(l2.id)).toBeNull();
    expect(await store.keys()).toEqual([]);

    // Logout: the server revokes the session (so its leases), and the client wipes the cache.
    device = Date.now();
    const l3 = await cache2.download(w2.clan, w2.A);
    await cache2.clearAll();
    expect(await store.keys()).toEqual([]);
    await post(w2.viewer.token, '/auth/logout');
    const check = await h.app.inject({ method: 'POST', url: '/offline/leases/check', payload: { leaseIds: [l3.id] }, headers: { authorization: `Bearer ${w2.viewer.token}` } });
    expect(check.statusCode).toBe(401);
  });

  it('a lease from a revoked session is reported REVOKED; foreign lease ids reveal nothing', async () => {
    const w = await world();
    const phone = (await h.call(null, 'POST', '/auth/login', { email: w.viewer.email, password: 'correct horse battery', session: 'bearer' })).json.token;
    const lease = (await h.call(phone, 'GET', `/clans/${w.clan}/offline-snapshot?branchId=${w.A}`)).json.lease.id;
    const sessions = (await h.call(w.viewer.token, 'GET', '/auth/sessions')).json;
    const phoneSession = sessions.find((s: any) => !s.current && s.kind === 'BEARER');
    await post(w.viewer.token, `/auth/sessions/${phoneSession.id}/revoke`);
    expect((await post(w.viewer.token, '/offline/leases/check', { leaseIds: [lease] })).json.leases).toEqual([{ id: lease, status: 'REVOKED' }]);
    const other = await h.user('off_other');
    expect((await post(other.token, '/offline/leases/check', { leaseIds: [lease] })).json.leases[0].status).toBe('REVOKED');
  });
});
