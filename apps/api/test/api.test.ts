import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness, type Harness } from './harness.js';

let h: Harness;
beforeAll(async () => { h = await harness(); });
afterAll(async () => { await h?.close(); });

async function mkClan(token: string, name = 'Họ Nguyễn') {
  const r = await h.call(token, 'POST', '/clans', { name });
  expect(r.status).toBe(201);
  return r.json.id as string;
}
async function mkBranch(token: string, clanId: string, name: string, parentId: string | null = null) {
  const r = await h.call(token, 'POST', `/clans/${clanId}/branches`, { name, parentId });
  expect(r.status).toBe(201);
  return r.json.id as string;
}
async function mkPerson(token: string, clanId: string, fullName: string, extra: object = {}) {
  const r = await h.call(token, 'POST', `/clans/${clanId}/persons`, { fullName, ...extra });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return r.json.id as string;
}
const grant = (token: string, clanId: string, email: string, role: string, branchId: string | null = null) =>
  h.call(token, 'POST', `/clans/${clanId}/grants`, { subjectEmail: email, role, branchId });

describe('authentication', () => {
  it('registers, logs in, rejects bad credentials and revoked sessions', async () => {
    const u = await h.user('auth1');
    expect((await h.call(u.token, 'GET', '/me')).json.email).toBe(u.email);
    expect((await h.call(null, 'GET', '/me')).status).toBe(401);
    expect((await h.call('garbage', 'GET', '/me')).status).toBe(401);
    const bad = await h.call(null, 'POST', '/auth/login', { email: u.email, password: 'wrong password!!' });
    expect(bad.status).toBe(401);
    const unknown = await h.call(null, 'POST', '/auth/login', { email: 'nobody@example.test', password: 'wrong password!!' });
    expect(unknown.json).toEqual(bad.json); // no account enumeration via login
    const ok = await h.call(null, 'POST', '/auth/login', { email: u.email, password: 'correct horse battery', session: 'bearer' });
    expect(ok.status).toBe(200);
    await h.call(ok.json.token, 'POST', '/auth/logout');
    expect((await h.call(ok.json.token, 'GET', '/me')).status).toBe(401);
    expect((await h.call(null, 'POST', '/auth/register', { email: u.email, password: 'correct horse battery', displayName: 'x' })).status).toBe(409);
    expect((await h.call(null, 'POST', '/auth/register', { email: 'a@b.test', password: 'short', displayName: 'x' })).status).toBe(400);
  });

  it('never stores plaintext passwords or session tokens', async () => {
    const u = await h.user('auth2');
    const a = await h.db.query<any>('SELECT password_hash FROM accounts WHERE id = $1', [u.id]);
    expect(a.rows[0].password_hash).toMatch(/^scrypt\$/);
    expect(a.rows[0].password_hash).not.toContain('correct horse');
    const s = await h.db.query<any>('SELECT token_hash FROM sessions WHERE account_id = $1', [u.id]);
    expect(s.rows[0].token_hash).not.toBe(u.token);
  });
});

describe('browser sessions and account recovery', () => {
  const cookieOf = (res: any) => String(res.headers['set-cookie']).split(';')[0]!;

  it('sets an HttpOnly SameSite=Strict cookie and enforces the CSRF header on writes', async () => {
    const res = await h.app.inject({ method: 'POST', url: '/auth/register', payload: { email: 'cookie1@example.test', password: 'correct horse battery', displayName: 'c' } });
    const sc = String(res.headers['set-cookie']);
    expect(sc).toContain('HttpOnly');
    expect(sc).toContain('SameSite=Strict');
    const cookie = cookieOf(res);
    expect((await h.app.inject({ method: 'GET', url: '/me', headers: { cookie } })).statusCode).toBe(200);
    const noCsrf = await h.app.inject({ method: 'POST', url: '/clans', headers: { cookie }, payload: { name: 'x' } });
    expect(noCsrf.statusCode).toBe(403);
    expect(JSON.parse(noCsrf.body).error).toBe('csrf_check_failed');
    expect((await h.app.inject({ method: 'POST', url: '/clans', headers: { cookie, 'x-fh-csrf': '1' }, payload: { name: 'x' } })).statusCode).toBe(201);
    const out = await h.app.inject({ method: 'POST', url: '/auth/logout', headers: { cookie, 'x-fh-csrf': '1' } });
    expect(out.statusCode).toBe(204);
    expect(String(out.headers['set-cookie'])).toContain('Max-Age=0');
    expect((await h.app.inject({ method: 'GET', url: '/me', headers: { cookie } })).statusCode).toBe(401);
  });

  it('password reset: no account enumeration, single use, expires, revokes sessions', async () => {
    const u = await h.user('reset1');
    const a = await h.call(null, 'POST', '/auth/password-reset/request', { email: u.email });
    const b = await h.call(null, 'POST', '/auth/password-reset/request', { email: 'ghost@example.test' });
    expect([a.status, b.status]).toEqual([202, 202]);
    expect(a.json).toEqual(b.json);
    const mail = await h.db.query<any>('SELECT body FROM outbox WHERE recipient=$1 ORDER BY id DESC LIMIT 1', [u.email]);
    const token = mail.rows[0].body.match(/#\/reset\/([A-Za-z0-9_-]+)/)[1];
    expect((await h.call(null, 'POST', '/auth/password-reset/confirm', { token, newPassword: 'a brand new password' })).status).toBe(204);
    expect((await h.call(null, 'POST', '/auth/password-reset/confirm', { token, newPassword: 'another new password' })).status).toBe(410);
    expect((await h.call(u.token, 'GET', '/me')).status).toBe(401); // old sessions revoked
    expect((await h.call(null, 'POST', '/auth/login', { email: u.email, password: 'a brand new password' })).status).toBe(200);
    await h.call(null, 'POST', '/auth/password-reset/request', { email: u.email });
    await h.db.query("UPDATE password_resets SET expires_at = now() - interval '1 second' WHERE used_at IS NULL");
    const mail2 = await h.db.query<any>('SELECT body FROM outbox WHERE recipient=$1 ORDER BY id DESC LIMIT 1', [u.email]);
    const t2 = mail2.rows[0].body.match(/#\/reset\/([A-Za-z0-9_-]+)/)[1];
    expect((await h.call(null, 'POST', '/auth/password-reset/confirm', { token: t2, newPassword: 'yet another password' })).status).toBe(410);
  });

  it('change password requires the current one and signs out other sessions', async () => {
    const u = await h.user('chpw1');
    const other = (await h.call(null, 'POST', '/auth/login', { email: u.email, password: 'correct horse battery', session: 'bearer' })).json.token;
    expect((await h.call(u.token, 'POST', '/auth/change-password', { currentPassword: 'wrong', newPassword: 'new password 123' })).status).toBe(401);
    expect((await h.call(u.token, 'POST', '/auth/change-password', { currentPassword: 'correct horse battery', newPassword: 'new password 123' })).status).toBe(204);
    expect((await h.call(u.token, 'GET', '/me')).status).toBe(200);
    expect((await h.call(other, 'GET', '/me')).status).toBe(401);
  });
});

describe('tenant isolation (clans)', () => {
  it('non-members get 404 for every clan resource, and cannot reach persons by id from another clan URL', async () => {
    const a = await h.user('iso_a'), b = await h.user('iso_b');
    const clanA = await mkClan(a.token), clanB = await mkClan(b.token, 'Họ Trần');
    const personA = await mkPerson(a.token, clanA, 'Nguyễn Văn A');
    for (const path of ['', '/persons', '/branches', '/grants', '/audit', `/persons/${personA}`]) {
      expect((await h.call(b.token, 'GET', `/clans/${clanA}${path}`)).status, path).toBe(404);
    }
    // IDOR: person of clan A requested through clan B (where b IS a member)
    expect((await h.call(b.token, 'GET', `/clans/${clanB}/persons/${personA}`)).status).toBe(404);
    expect((await h.call(b.token, 'POST', `/clans/${clanA}/persons`, { fullName: 'x' })).status).toBe(404);
    expect((await h.call(null, 'GET', `/clans/${clanA}/persons`)).status).toBe(401);
    expect((await h.call(a.token, 'GET', '/clans')).json.map((c: any) => c.id)).toEqual([clanA]);
  });

  it('database rejects cross-clan relationships and cross-clan branch parents', async () => {
    const a = await h.user('iso_c');
    const c1 = await mkClan(a.token), c2 = await mkClan(a.token, 'Other');
    const p1 = await mkPerson(a.token, c1, 'P1'), p2 = await mkPerson(a.token, c2, 'P2');
    await expect(h.db.query(
      "INSERT INTO relationships (clan_id, type, person_a, person_b, subtype, created_by) VALUES ($1,'PARENT_CHILD',$2,$3,'UNKNOWN',$4)",
      [c1, p1, p2, a.id])).rejects.toThrow();
    const b1 = await mkBranch(a.token, c1, 'B1');
    await expect(h.db.query('INSERT INTO branches (clan_id, parent_id, name) VALUES ($1,$2,$3)', [c2, b1, 'bad'])).rejects.toThrow();
    // API: relationship across clans is a 404 (person not visible in this clan)
    expect((await h.call(a.token, 'POST', `/clans/${c1}/relationships`, { type: 'PARENT_CHILD', personA: p1, personB: p2 })).status).toBe(404);
  });
});

describe('scoped governance', () => {
  it('branch managers have no authority over sibling branches; delegation chains are bounded', async () => {
    const admin = await h.user('gov_admin'), mgrA = await h.user('gov_mgrA'), ed = await h.user('gov_ed'), mgrB = await h.user('gov_mgrB');
    const clan = await mkClan(admin.token);
    const A = await mkBranch(admin.token, clan, 'A'), A1 = await mkBranch(admin.token, clan, 'A1', A), B = await mkBranch(admin.token, clan, 'B');
    expect((await grant(admin.token, clan, mgrA.email, 'BRANCH_MANAGER', A)).status).toBe(201);
    expect((await grant(admin.token, clan, mgrB.email, 'BRANCH_MANAGER', B)).status).toBe(201);

    // mgrA acts inside A tree
    await mkPerson(mgrA.token, clan, 'In A', { branchId: A });
    await mkPerson(mgrA.token, clan, 'In A1', { branchId: A1 });
    // ...but not in B or at clan level
    expect((await h.call(mgrA.token, 'POST', `/clans/${clan}/persons`, { fullName: 'x', branchId: B })).status).toBe(403);
    expect((await h.call(mgrA.token, 'POST', `/clans/${clan}/persons`, { fullName: 'x' })).status).toBe(403);
    expect((await h.call(mgrA.token, 'POST', `/clans/${clan}/branches`, { name: 'root' })).status).toBe(403);
    // privilege escalation attempts
    expect((await grant(mgrA.token, clan, ed.email, 'EDITOR', B)).status).toBe(403);
    expect((await grant(mgrA.token, clan, ed.email, 'CLAN_ADMIN')).status).toBe(403);
    expect((await grant(mgrA.token, clan, ed.email, 'EDITOR')).status).toBe(403);
    expect((await grant(ed.token, clan, ed.email, 'EDITOR', A)).status).toBe(404); // not a member yet
    // legitimate delegation
    const d = await grant(mgrA.token, clan, ed.email, 'EDITOR', A1);
    expect(d.status).toBe(201);
    // editor cannot delegate or review audit, cannot edit outside A1
    expect((await grant(ed.token, clan, mgrB.email, 'VIEWER', A1)).status).toBe(403);
    expect((await h.call(ed.token, 'GET', `/clans/${clan}/audit`)).status).toBe(403);
    expect((await h.call(ed.token, 'POST', `/clans/${clan}/persons`, { fullName: 'x', branchId: A })).status).toBe(403);
    await mkPerson(ed.token, clan, 'Editor made', { branchId: A1 });

    // mgrB cannot revoke A's delegations; mgrA can; revocation cascades immediately
    expect((await h.call(mgrB.token, 'POST', `/clans/${clan}/grants/${d.json.id}/revoke`, {})).status).toBe(403);
    expect((await h.call(mgrA.token, 'POST', `/clans/${clan}/grants/${d.json.id}/revoke`, { reason: 'left' })).status).toBe(204);
    expect((await h.call(ed.token, 'POST', `/clans/${clan}/persons`, { fullName: 'late', branchId: A1 })).status).toBe(404);

    // cascade: revoke mgrA's grant -> anything mgrA delegated stops working
    const ed2 = await h.user('gov_ed2');
    expect((await grant(mgrA.token, clan, ed2.email, 'EDITOR', A)).status).toBe(201);
    const mine = (await h.call(admin.token, 'GET', `/clans/${clan}/grants`)).json.find((g: any) => g.subjectId === mgrA.id);
    expect((await h.call(admin.token, 'POST', `/clans/${clan}/grants/${mine.id}/revoke`, {})).status).toBe(204);
    expect((await h.call(ed2.token, 'POST', `/clans/${clan}/persons`, { fullName: 'z', branchId: A })).status).toBe(404);
    expect((await h.call(mgrA.token, 'GET', `/clans/${clan}/persons`)).status).toBe(404);
  });

  it('keeps at least one clan admin and audits permission changes', async () => {
    const admin = await h.user('adm1'), other = await h.user('adm2');
    const clan = await mkClan(admin.token);
    const mine = (await h.call(admin.token, 'GET', `/clans/${clan}/grants`)).json[0];
    expect((await h.call(admin.token, 'POST', `/clans/${clan}/grants/${mine.id}/revoke`, {})).status).toBe(409);
    expect((await grant(admin.token, clan, other.email, 'CLAN_ADMIN')).status).toBe(201);
    expect((await h.call(admin.token, 'POST', `/clans/${clan}/grants/${mine.id}/revoke`, { reason: 'handover' })).status).toBe(204);
    const log = (await h.call(other.token, 'GET', `/clans/${clan}/audit`)).json;
    expect(log.map((r: any) => r.action)).toEqual(expect.arrayContaining(['clan.create', 'grant.create', 'grant.revoke']));
    expect(log.find((r: any) => r.action === 'grant.revoke').reason).toBe('handover');
  });

  it('audit log is append-only at the database level', async () => {
    const u = await h.user('aud1');
    await mkClan(u.token);
    await expect(h.db.query('UPDATE audit_log SET action = $1', ['x'])).rejects.toThrow(/append-only/);
    await expect(h.db.query('DELETE FROM audit_log')).rejects.toThrow(/append-only/);
    await expect(h.db.query('DELETE FROM grants')).rejects.toThrow(/cannot be deleted/);
  });

  it('expired grants stop working', async () => {
    const admin = await h.user('exp_admin'), v = await h.user('exp_v');
    const clan = await mkClan(admin.token);
    const r = await h.call(admin.token, 'POST', `/clans/${clan}/grants`, { subjectEmail: v.email, role: 'VIEWER', expiresAt: new Date(Date.now() + 60_000).toISOString() });
    expect(r.status).toBe(201);
    expect((await h.call(v.token, 'GET', `/clans/${clan}/persons`)).status).toBe(200);
    await h.db.query("UPDATE grants SET expires_at = now() - interval '1 second' WHERE id = $1", [r.json.id]);
    expect((await h.call(v.token, 'GET', `/clans/${clan}/persons`)).status).toBe(404);
    expect((await h.call(admin.token, 'POST', `/clans/${clan}/grants`, { subjectEmail: v.email, role: 'VIEWER', expiresAt: '2000-01-01T00:00:00Z' })).status).toBe(422);
  });
});

describe('privacy: personal records', () => {
  it('personal persons are visible to the owner only, even to clan admins; never leak via search, graph, or audit', async () => {
    const admin = await h.user('priv_admin'), member = await h.user('priv_member');
    const clan = await mkClan(admin.token);
    expect((await grant(admin.token, clan, member.email, 'EDITOR')).status).toBe(201);
    const pub = await mkPerson(admin.token, clan, 'Public Ancestor');
    const secret = await mkPerson(member.token, clan, 'Secret Cousin Zed', { state: 'PERSONAL', givenName: 'ZedSecretGiven' });
    expect((await h.call(member.token, 'GET', `/clans/${clan}/persons/${secret}`)).status).toBe(200);
    expect((await h.call(admin.token, 'GET', `/clans/${clan}/persons/${secret}`)).status).toBe(404);
    const list = (await h.call(admin.token, 'GET', `/clans/${clan}/persons?q=zed`)).json;
    expect(list).toEqual([]);
    expect((await h.call(member.token, 'GET', `/clans/${clan}/persons?q=zed`)).json).toHaveLength(1);
    // relationship to a private person is refused, so no edge can expose it
    const rel = await h.call(member.token, 'POST', `/clans/${clan}/relationships`, { type: 'PARENT_CHILD', personA: pub, personB: secret });
    expect(rel.status).toBe(422);
    expect((await h.call(admin.token, 'POST', `/clans/${clan}/relationships`, { type: 'PARENT_CHILD', personA: pub, personB: secret })).status).toBe(404);
    // audit trail contains no private content
    const audit = JSON.stringify((await h.call(admin.token, 'GET', `/clans/${clan}/audit`)).json);
    expect(audit).not.toContain('Zed');
    expect(audit).not.toContain('ZedSecretGiven');
  });

  it('SQL-level: search input is parameterised and LIKE wildcards are escaped', async () => {
    const u = await h.user('inj1');
    const clan = await mkClan(u.token);
    await mkPerson(u.token, clan, 'Alice');
    await mkPerson(u.token, clan, '100%');
    expect((await h.call(u.token, 'GET', `/clans/${clan}/persons?q=${encodeURIComponent("'; DROP TABLE persons; --")}`)).json).toEqual([]);
    expect((await h.call(u.token, 'GET', `/clans/${clan}/persons?q=%25`)).json.map((p: any) => p.fullName)).toEqual(['100%']);
    expect((await h.call(u.token, 'GET', `/clans/${clan}/persons?q=_`)).json).toEqual([]);
  });

  it('branch-scoped readers only see their branch plus clan-level records', async () => {
    const admin = await h.user('vis_admin'), v = await h.user('vis_v');
    const clan = await mkClan(admin.token);
    const A = await mkBranch(admin.token, clan, 'A'), B = await mkBranch(admin.token, clan, 'B');
    await mkPerson(admin.token, clan, 'InA', { branchId: A });
    await mkPerson(admin.token, clan, 'InB', { branchId: B });
    await mkPerson(admin.token, clan, 'ClanLevel');
    expect((await grant(admin.token, clan, v.email, 'VIEWER', A)).status).toBe(201);
    const names = (await h.call(v.token, 'GET', `/clans/${clan}/persons`)).json.map((p: any) => p.fullName).sort();
    expect(names).toEqual(['ClanLevel', 'InA']);
    expect((await h.call(v.token, 'POST', `/clans/${clan}/persons`, { fullName: 'nope', branchId: A })).status).toBe(403);
  });
});

describe('person publishing, moves, relationship certainty, permission summary', () => {
  it('owner publishes a personal person (needs edit rights); others cannot see it before', async () => {
    const admin = await h.user('pub_admin'), v = await h.user('pub_v');
    const clan = await mkClan(admin.token);
    await grant(admin.token, clan, v.email, 'VIEWER');
    const p = await mkPerson(v.token, clan, 'Nháp riêng', { state: 'PERSONAL' });
    expect((await h.call(admin.token, 'PATCH', `/clans/${clan}/persons/${p}`, { state: 'SHARED' })).status).toBe(404);
    expect((await h.call(v.token, 'PATCH', `/clans/${clan}/persons/${p}`, { state: 'SHARED' })).status).toBe(403); // viewer cannot publish
    const p2 = await mkPerson(admin.token, clan, 'Admin nháp', { state: 'PERSONAL' });
    expect((await h.call(admin.token, 'PATCH', `/clans/${clan}/persons/${p2}`, { state: 'SHARED' })).json.state).toBe('SHARED');
    expect((await h.call(v.token, 'GET', `/clans/${clan}/persons/${p2}`)).status).toBe(200);
    const audit = (await h.call(admin.token, 'GET', `/clans/${clan}/audit`)).json;
    expect(audit.some((r: any) => r.action === 'person.publish')).toBe(true);
    expect(JSON.stringify(audit)).not.toContain('Nháp riêng');
  });

  it('moving a person between branches requires edit rights on both branches', async () => {
    const admin = await h.user('mv_admin'), m = await h.user('mv_m');
    const clan = await mkClan(admin.token);
    const A = await mkBranch(admin.token, clan, 'A'), B = await mkBranch(admin.token, clan, 'B');
    await grant(admin.token, clan, m.email, 'BRANCH_MANAGER', A);
    const p = await mkPerson(m.token, clan, 'Di chuyển', { branchId: A });
    expect((await h.call(m.token, 'PATCH', `/clans/${clan}/persons/${p}`, { branchId: B })).status).toBe(403);
    expect((await h.call(admin.token, 'PATCH', `/clans/${clan}/persons/${p}`, { branchId: B, reason: 'chuyển chi' })).json.branchId).toBe(B);
    expect((await h.call(m.token, 'GET', `/clans/${clan}/persons/${p}`)).status).toBe(404);
  });

  it('relationship certainty: editors mark disputed, only reviewers mark official, always with reason and audit', async () => {
    const admin = await h.user('cert_admin'), ed = await h.user('cert_ed');
    const clan = await mkClan(admin.token);
    await grant(admin.token, clan, ed.email, 'EDITOR');
    const [x, y] = [await mkPerson(admin.token, clan, 'X'), await mkPerson(admin.token, clan, 'Y')];
    const r = (await h.call(ed.token, 'POST', `/clans/${clan}/relationships`, { type: 'PARENT_CHILD', personA: x, personB: y })).json;
    expect((await h.call(ed.token, 'POST', `/clans/${clan}/relationships/${r.id}/certainty`, { certainty: 'DISPUTED' })).status).toBe(400);
    expect((await h.call(ed.token, 'POST', `/clans/${clan}/relationships/${r.id}/certainty`, { certainty: 'DISPUTED', reason: 'Hai bản gia phả khác nhau' })).status).toBe(200);
    expect((await h.call(ed.token, 'POST', `/clans/${clan}/relationships/${r.id}/certainty`, { certainty: 'OFFICIAL', reason: 'x' })).status).toBe(403);
    expect((await h.call(admin.token, 'POST', `/clans/${clan}/relationships/${r.id}/certainty`, { certainty: 'OFFICIAL', reason: 'Đã đối chiếu' })).status).toBe(200);
    const log = (await h.call(admin.token, 'GET', `/clans/${clan}/audit`)).json.filter((a: any) => a.action === 'relationship.certainty');
    expect(log.map((a: any) => a.reason)).toEqual(['Đã đối chiếu', 'Hai bản gia phả khác nhau']);
  });

  it('permission summary reflects scoped grants', async () => {
    const admin = await h.user('perm_admin'), m = await h.user('perm_m');
    const clan = await mkClan(admin.token);
    const A = await mkBranch(admin.token, clan, 'A'), B = await mkBranch(admin.token, clan, 'B');
    await grant(admin.token, clan, m.email, 'BRANCH_MANAGER', A);
    const me = (await h.call(m.token, 'GET', `/clans/${clan}/me`)).json;
    expect(me.roles).toEqual([expect.objectContaining({ role: 'BRANCH_MANAGER', branchId: A })]);
    expect(me.permissions.clan).toEqual([]);
    expect(me.permissions.branches[A]).toContain('claim.review');
    expect(me.permissions.branches[B]).toEqual([]);
    const grants = (await h.call(admin.token, 'GET', `/clans/${clan}/grants`)).json;
    expect(grants.find((g: any) => g.subjectId === m.id)).toMatchObject({ subjectName: 'perm_m', grantedByName: 'perm_admin' });
  });
});

describe('genealogy graph', () => {
  it('supports multiple marriages, adoptive and biological parents, and ancestors/descendants views', async () => {
    const u = await h.user('gen1');
    const clan = await mkClan(u.token);
    const [gf, gm, f, m, m2, kid, step] = await Promise.all(['GF', 'GM', 'F', 'M', 'M2', 'Kid', 'Step'].map(n => mkPerson(u.token, clan, n)));
    const rel = (type: string, a: string, b: string, extra: object = {}) =>
      h.call(u.token, 'POST', `/clans/${clan}/relationships`, { type, personA: a, personB: b, ...extra });
    expect((await rel('PARENT_CHILD', gf!, f!, { subtype: 'BIOLOGICAL' })).status).toBe(201);
    expect((await rel('PARENT_CHILD', gm!, f!, { subtype: 'BIOLOGICAL' })).status).toBe(201);
    expect((await rel('SPOUSE', f!, m!, { subtype: 'MARRIAGE', startDate: '1980', endDate: '1990' })).status).toBe(201);
    expect((await rel('SPOUSE', m2!, f!, { subtype: 'MARRIAGE', startDate: '1992' })).status).toBe(201); // multiple marriages
    expect((await rel('SPOUSE', f!, m!, { subtype: 'MARRIAGE', startDate: '1995' })).status).toBe(201); // remarriage, different dates
    expect((await rel('SPOUSE', m!, f!, { subtype: 'MARRIAGE', startDate: '1995' })).status).toBe(409); // duplicate (unordered)
    expect((await rel('PARENT_CHILD', f!, kid!, { subtype: 'BIOLOGICAL' })).status).toBe(201);
    expect((await rel('PARENT_CHILD', m!, kid!, { subtype: 'BIOLOGICAL' })).status).toBe(201);
    expect((await rel('PARENT_CHILD', m2!, kid!, { subtype: 'BIOLOGICAL' })).status).toBe(422); // third bio parent
    expect((await rel('PARENT_CHILD', m2!, kid!, { subtype: 'ADOPTIVE', certainty: 'UNCERTAIN' })).status).toBe(201);
    expect((await rel('PARENT_CHILD', m2!, step!, { subtype: 'STEP' })).status).toBe(201);

    const anc = (await h.call(u.token, 'GET', `/clans/${clan}/persons/${kid}/ancestors`)).json;
    expect(anc.nodes.map((n: any) => n.fullName).sort()).toEqual(['F', 'GF', 'GM', 'Kid', 'M', 'M2']);
    expect(anc.nodes.find((n: any) => n.fullName === 'GF').generation).toBe(2);
    const desc = (await h.call(u.token, 'GET', `/clans/${clan}/persons/${gf}/descendants`)).json;
    expect(desc.nodes.map((n: any) => n.fullName).sort()).toEqual(['F', 'GF', 'Kid']);
    const limited = (await h.call(u.token, 'GET', `/clans/${clan}/persons/${kid}/ancestors?depth=1`)).json;
    expect(limited.nodes.map((n: any) => n.fullName).sort()).toEqual(['F', 'Kid', 'M', 'M2']);
    const rels = (await h.call(u.token, 'GET', `/clans/${clan}/persons/${f}/relationships`)).json;
    expect(rels.length).toBeGreaterThanOrEqual(6);
  });

  it('rejects self references and ancestry cycles (including long ones) but allows legitimate shapes', async () => {
    const u = await h.user('gen2');
    const clan = await mkClan(u.token);
    const ids = await Promise.all(['a', 'b', 'c', 'd'].map(n => mkPerson(u.token, clan, n)));
    const rel = (a: string, b: string) => h.call(u.token, 'POST', `/clans/${clan}/relationships`, { type: 'PARENT_CHILD', personA: a, personB: b });
    expect((await rel(ids[0]!, ids[0]!)).json.error).toBe('self_relationship');
    expect((await rel(ids[0]!, ids[1]!)).status).toBe(201);
    expect((await rel(ids[1]!, ids[2]!)).status).toBe(201);
    expect((await rel(ids[2]!, ids[3]!)).status).toBe(201);
    expect((await rel(ids[3]!, ids[0]!)).json.error).toBe('relationship_cycle');
    expect((await rel(ids[1]!, ids[0]!)).json.error).toBe('relationship_cycle');
    // diamond (two paths to same ancestor) is legitimate
    expect((await rel(ids[0]!, ids[2]!)).status).toBe(201);
    // database-level self reference guard
    await expect(h.db.query(
      "INSERT INTO relationships (clan_id, type, person_a, person_b, created_by) VALUES ($1,'PARENT_CHILD',$2,$2,$3)", [clan, ids[0], u.id])).rejects.toThrow();
  });

  it('detects cycles through more than 500 generations (regression: no depth cut-off)', async () => {
    const u = await h.user('gen_deep');
    const clan = await mkClan(u.token);
    const n = 620;
    const ids = Array.from({ length: n }, () => crypto.randomUUID());
    for (let i = 0; i < n; i += 200) {
      const chunk = ids.slice(i, i + 200);
      await h.db.query(`INSERT INTO persons (id, clan_id, owner_id, full_name) SELECT x, $1, $2, 'p' FROM unnest($3::uuid[]) x`, [clan, u.id, chunk]);
    }
    await h.db.query(
      `INSERT INTO relationships (clan_id, type, person_a, person_b, subtype, created_by)
       SELECT $1, 'PARENT_CHILD', a, b, 'BIOLOGICAL', $2 FROM unnest($3::uuid[], $4::uuid[]) AS t(a, b)`,
      [clan, u.id, ids.slice(0, -1), ids.slice(1)]);
    const r = await h.call(u.token, 'POST', `/clans/${clan}/relationships`, { type: 'PARENT_CHILD', personA: ids[n - 1], personB: ids[0], subtype: 'ADOPTIVE' });
    expect(r.json.error).toBe('relationship_cycle');
  });

  it('concurrent opposite relationship requests cannot create a cycle', async () => {
    const u = await h.user('gen3');
    const clan = await mkClan(u.token);
    const [x, y] = await Promise.all([mkPerson(u.token, clan, 'x'), mkPerson(u.token, clan, 'y')]);
    const res = await Promise.all([
      h.call(u.token, 'POST', `/clans/${clan}/relationships`, { type: 'PARENT_CHILD', personA: x, personB: y }),
      h.call(u.token, 'POST', `/clans/${clan}/relationships`, { type: 'PARENT_CHILD', personA: y, personB: x }),
    ]);
    expect(res.map(r => r.status).sort()).toEqual([201, 422]);
  });

  it('cross-branch relationships need edit authority on one endpoint and visibility of the other', async () => {
    const admin = await h.user('xb_admin'), mA = await h.user('xb_mA');
    const clan = await mkClan(admin.token);
    const A = await mkBranch(admin.token, clan, 'A'), B = await mkBranch(admin.token, clan, 'B');
    await grant(admin.token, clan, mA.email, 'BRANCH_MANAGER', A);
    const inA = await mkPerson(admin.token, clan, 'inA', { branchId: A });
    const inB = await mkPerson(admin.token, clan, 'inB', { branchId: B });
    // mA cannot even see inB -> 404 (no existence leak)
    expect((await h.call(mA.token, 'POST', `/clans/${clan}/relationships`, { type: 'SPOUSE', personA: inA, personB: inB })).status).toBe(404);
    // a viewer-in-B + editor-in-A can link
    await grant(admin.token, clan, mA.email, 'VIEWER', B);
    expect((await h.call(mA.token, 'POST', `/clans/${clan}/relationships`, { type: 'SPOUSE', personA: inA, personB: inB, subtype: 'MARRIAGE' })).status).toBe(201);
  });
});


