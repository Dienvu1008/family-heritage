// The shared client SDK (@fh/client) against the real API, in bearer mode as a native app would use it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiClient, ApiError, isCompatible, memoryStore, type FetchLike } from '@fh/client';
import { API_VERSION } from '@fh/contracts';
import { harness, type Harness } from './harness.js';

let h: Harness;
beforeAll(async () => { h = await harness(); });
afterAll(async () => { await h?.close(); });

/** Adapts Fastify's in-process inject() to the FetchLike contract (stands in for a device's fetch). */
const injectFetch = (): FetchLike => async (url, init) => {
  const res = await h.app.inject({ method: init.method as any, url, headers: init.headers, payload: init.body as any });
  return {
    status: res.statusCode, ok: res.statusCode < 400,
    headers: { get: (n: string) => (res.headers[n.toLowerCase()] as string | undefined) ?? null },
    json: async () => JSON.parse(res.body), text: async () => res.body,
  };
};

describe('shared client SDK, native-style bearer authentication', () => {
  it('runs a full workflow without cookies: register, clan, persons, relationship, claim, memorial, tree', async () => {
    const secure = memoryStore();
    const api = createApiClient({ baseUrl: '', fetch: injectFetch(), auth: { kind: 'bearer', getToken: () => secure.get('session') }, clientId: 'test-native/1' });
    expect(isCompatible(await api.meta(), API_VERSION)).toBe(true);
    const reg = await api.auth.register({ email: `native.${Date.now()}@example.test`, password: 'correct horse battery', displayName: 'Native' });
    await secure.set('session', reg.token);
    expect((await api.auth.me()).displayName).toBe('Native');

    const clan = await api.clans.create({ name: 'Họ Trịnh' });
    const dad = await api.persons.create(clan.id, { fullName: 'Trịnh Văn Cha', sex: 'MALE' });
    const kid = await api.persons.create(clan.id, { fullName: 'Trịnh Văn Con' });
    await api.relationships.create(clan.id, { type: 'PARENT_CHILD', personA: dad.id, personB: kid.id, subtype: 'BIOLOGICAL' });
    await api.persons.addClaim(clan.id, dad.id, {
      field: 'DEATH_DATE', value: { date: { calendar: 'LUNAR', year: 1990, month: 12, day: 3, qualifier: 'EXACT' } }, approveReason: 'Bia mộ',
    });
    const m = await api.persons.setMemorial(clan.id, dad.id, { source: 'DEATH_CLAIM' });
    expect(m).toMatchObject({ lunarMonth: 12, lunarDay: 3 });
    const tree = await api.persons.descendants(clan.id, dad.id, 3);
    expect(tree.nodes.map(n => n.fullName).sort()).toEqual(['Trịnh Văn Cha', 'Trịnh Văn Con']);
    const facts = await api.persons.facts(clan.id, dad.id);
    expect(facts.DEATH_DATE?.state).toBe('OFFICIAL');

    // Server-side rules hold for every client: a cycle is rejected with a typed, localized error.
    const err = await api.relationships.create(clan.id, { type: 'PARENT_CHILD', personA: kid.id, personB: dad.id }).catch(e => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.code).toBe('relationship_cycle');

    // Logging out revokes the token for this client too.
    await api.auth.logout();
    expect(await api.auth.me().catch(e => e.code)).toBe('unauthenticated');
  });

  it('media upload works with raw bytes (no browser Blob needed)', async () => {
    const secure = memoryStore();
    const api = createApiClient({ baseUrl: '', fetch: injectFetch(), auth: { kind: 'bearer', getToken: () => secure.get('t') } });
    const reg = await api.auth.register({ email: `native.media.${Date.now()}@example.test`, password: 'correct horse battery', displayName: 'M' });
    await secure.set('t', reg.token);
    const clan = await api.clans.create({ name: 'Họ Media' });
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
    const media = await api.media.upload(clan.id, png, { title: 'Ảnh', filename: 'a.png' });
    expect(media).toMatchObject({ kind: 'IMAGE', mime: 'image/png' });
    expect((await api.media.list(clan.id)).map(x => x.id)).toEqual([media.id]);
  });
});
