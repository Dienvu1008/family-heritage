import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  ApiError, createApiClient, isCompatible, layoutTree, memoryStore, pendingInvitation, permissionView, type HttpRequestInit,
} from '../src/index.js';

function fakeFetch(status = 200, body: unknown = { ok: true }) {
  const calls: Array<{ url: string; init: HttpRequestInit }> = [];
  const fetch = async (url: string, init: HttpRequestInit) => {
    calls.push({ url, init });
    return {
      status, ok: status < 400,
      headers: { get: (n: string) => (n.toLowerCase() === 'content-type' ? 'application/json' : null) },
      json: async () => body, text: async () => JSON.stringify(body),
    };
  };
  return { fetch, calls };
}

describe('API client', () => {
  it('cookie mode (web): same-origin credentials, CSRF header, no Authorization', async () => {
    const f = fakeFetch();
    const c = createApiClient({ baseUrl: '', fetch: f.fetch, auth: { kind: 'cookie' } });
    await c.clans.create({ name: 'Họ Lê' });
    expect(f.calls[0]!.url).toBe('/clans');
    expect(f.calls[0]!.init).toMatchObject({ method: 'POST', credentials: 'same-origin', body: JSON.stringify({ name: 'Họ Lê' }) });
    expect(f.calls[0]!.init.headers['x-fh-csrf']).toBe('1');
    expect(f.calls[0]!.init.headers.authorization).toBeUndefined();
  });

  it('bearer mode (native): token from secure storage, no cookies', async () => {
    const f = fakeFetch();
    const store = memoryStore();
    await store.set('token', 'abc123');
    const c = createApiClient({ baseUrl: 'https://giapha.example.vn', fetch: f.fetch, auth: { kind: 'bearer', getToken: () => store.get('token') }, clientId: 'android/1.0.0' });
    await c.persons.search('clan-1', { q: 'Nguyễn Văn', limit: 10 });
    expect(f.calls[0]!.url).toBe('https://giapha.example.vn/clans/clan-1/persons?q=Nguy%E1%BB%85n%20V%C4%83n&limit=10');
    expect(f.calls[0]!.init.headers.authorization).toBe('Bearer abc123');
    expect(f.calls[0]!.init.credentials).toBe('omit');
    expect(f.calls[0]!.init.headers['x-fh-client']).toBe('android/1.0.0');
  });

  it('bearer clients persist the token after login and forget it on logout and on 401', async () => {
    const store = memoryStore();
    let signedOut = 0;
    const responses = [
      { status: 200, body: { session: 'bearer', token: 'tok-1', expiresAt: 'x' } },
      { status: 204, body: null },
      { status: 200, body: { session: 'bearer', token: 'tok-2', expiresAt: 'x' } },
      { status: 401, body: { error: 'unauthenticated' } },
    ];
    const fetch = async () => { const r = responses.shift()!; return { status: r.status, ok: r.status < 400, headers: { get: () => 'application/json' }, json: async () => r.body, text: async () => '' }; };
    const c = createApiClient({ baseUrl: '', fetch, auth: { kind: 'bearer', getToken: () => store.get('t'), setToken: v => (v ? store.set('t', v) : store.remove('t')), onSignedOut: () => { signedOut++; } } });
    await c.auth.login({ email: 'a@b.vn', password: 'x' });
    expect(await store.get('t')).toBe('tok-1');
    await c.auth.logout();
    expect(await store.get('t')).toBeNull();
    await c.auth.login({ email: 'a@b.vn', password: 'x' });
    await c.auth.me().catch(() => undefined);
    expect(await store.get('t')).toBeNull();
    expect(signedOut).toBe(1);
  });

  it('maps errors to codes and Vietnamese messages; network failures are explicit', async () => {
    const c = createApiClient({ baseUrl: '', fetch: fakeFetch(422, { error: 'relationship_cycle' }).fetch, auth: { kind: 'cookie' } });
    const e = await c.relationships.create('c', { type: 'PARENT_CHILD', personA: 'a', personB: 'b' }).catch(x => x);
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 422, code: 'relationship_cycle' });
    expect(e.message).toContain('tổ tiên');
    const down = createApiClient({ baseUrl: '', fetch: async () => { throw new Error('offline'); }, auth: { kind: 'cookie' } });
    expect(await down.auth.me().catch(x => x.code)).toBe('network_error');
  });

  it('uploads raw binaries with metadata in the query string', async () => {
    const f = fakeFetch(201, { id: 'm1' });
    const c = createApiClient({ baseUrl: '', fetch: f.fetch, auth: { kind: 'cookie' } });
    const bytes = new Uint8Array([1, 2, 3]);
    await c.media.upload('c1', bytes, { title: 'Ảnh', filename: 'a.png', visibility: 'PERSONAL' });
    expect(f.calls[0]!.url).toBe('/clans/c1/media?title=%E1%BA%A2nh&filename=a.png&visibility=PERSONAL');
    expect(f.calls[0]!.init.body).toBe(bytes);
    expect(f.calls[0]!.init.headers['content-type']).toBe('application/octet-stream');
  });
});

describe('shared client logic', () => {
  it('permission hints follow scoped grants', () => {
    const v = permissionView({
      clan: { id: 'c', name: 'n', description: '', created_at: '' }, roles: [],
      permissions: { clan: [], branches: { A: ['person.edit'], B: [] } },
    }, [{ id: 'A', parentId: null, name: 'Chi A' }]);
    expect(v.can('person.edit')).toBe(true);
    expect(v.can('person.edit', 'A')).toBe(true);
    expect(v.can('person.edit', 'B')).toBe(false);
    expect(v.can('person.edit', null)).toBe(false);
    expect(v.branchName('A')).toBe('Chi A');
    expect(v.branchName(null)).toBe('Toàn dòng họ');
  });

  it('pending invitation is remembered once in session storage', async () => {
    const p = pendingInvitation(memoryStore());
    await p.remember('tok');
    expect(await p.take()).toBe('tok');
    expect(await p.take()).toBeNull();
  });

  it('tree layout places ancestors above descendants, each node once', () => {
    const n = (id: string, generation: number) => ({ id, fullName: id, generation, givenName: null, familyName: null, sex: 'UNKNOWN' as const, branchId: null, state: 'SHARED', isDeceased: null, ownerId: 'o', private: false });
    const e = (p: string, c: string) => ({ id: p + c, parentId: p, childId: c, subtype: 'BIOLOGICAL', certainty: 'REPORTED' });
    const t = layoutTree({ nodes: [n('me', 0), n('dad', 1), n('mom', 1)], edges: [e('dad', 'me'), e('mom', 'me')] },
      { nodes: [n('me', 0), n('kid', 1)], edges: [e('me', 'kid')] });
    const y = Object.fromEntries(t.nodes.map(x => [x.id, x.y]));
    expect(t.nodes).toHaveLength(4);
    expect(y.dad).toBeLessThan(y.me!);
    expect(y.kid).toBeGreaterThan(y.me!);
    expect(t.edges).toHaveLength(3);
  });

  it('version compatibility uses the major version window', () => {
    expect(isCompatible({ apiVersion: '1', minClientApiVersion: '1' }, '1')).toBe(true);
    expect(isCompatible({ apiVersion: '2', minClientApiVersion: '2' }, '1')).toBe(false);
  });
});

describe('platform independence of shared packages', () => {
  // tsconfig.shared.json already compiles these packages without DOM or Node typings; this test
  // additionally guards against `any`-typed escapes and framework imports.
  const forbidden = [/\bwindow\./, /\bdocument\./, /\bnavigator\./, /\blocalStorage\b/, /\bsessionStorage\./, /\bprocess\./,
    /from 'node:/, /require\(/, /from 'react/, /from 'fastify/, /from 'pg'/];
  const walk = (d: string): string[] => readdirSync(d).flatMap(f => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  it('declared dependencies of shared packages stay minimal (no UI framework, server or platform libraries)', () => {
    const deps = (p: string) => Object.keys(JSON.parse(readFileSync(`packages/${p}/package.json`, 'utf8')).dependencies ?? {}).sort();
    expect(deps('core')).toEqual([]);
    expect(deps('contracts')).toEqual(['@fh/core', 'zod']);
    expect(deps('client')).toEqual(['@fh/contracts', '@fh/core']);
  });

  it('web pages reach device APIs only through apps/web/src/platform.ts', () => {
    const device = [/\bnavigator\./, /\bsessionStorage\./, /\blocalStorage\b/];
    const hits = walk('apps/web/src/pages').flatMap(f => {
      const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      return device.filter(r => r.test(code)).map(r => `${f}: ${r}`);
    });
    expect(hits).toEqual([]);
  });

  for (const pkg of ['core', 'contracts', 'client']) {
    it(`${pkg} uses no browser, Node or UI-framework APIs`, () => {
      const hits = walk(`packages/${pkg}/src`).flatMap(f => {
        const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''); // ignore comments
        return forbidden.filter(r => r.test(code)).map(r => `${f}: ${r}`);
      });
      expect(hits).toEqual([]);
    });
  }
});
