// Regression tests for findings of the independent security review (docs/security/threat-model.md).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness, type Harness } from './harness.js';
import { deliverOutbox } from '../src/mail.js';

let h: Harness;
beforeAll(async () => { h = await harness(); });
afterAll(async () => { await h?.close(); });
const post = (t: string | null, url: string, body?: unknown) => h.call(t, 'POST', url, body ?? {});

async function clanWith(prefix: string) {
  const admin = await h.user(`${prefix}_admin`);
  const clan = (await post(admin.token, '/clans', { name: prefix })).json.id as string;
  const A = (await post(admin.token, `/clans/${clan}/branches`, { name: 'A' })).json.id as string;
  const B = (await post(admin.token, `/clans/${clan}/branches`, { name: 'B' })).json.id as string;
  const person = async (t: string, fullName: string, extra: object = {}) => (await post(t, `/clans/${clan}/persons`, { fullName, ...extra })).json.id as string;
  const grant = (email: string, role: string, branchId: string | null = null, extra: object = {}) =>
    post(admin.token, `/clans/${clan}/grants`, { subjectEmail: email, role, branchId, ...extra });
  return { admin, clan, A, B, person, grant };
}

describe('F1: official relationships require review rights', () => {
  it('editors cannot create OFFICIAL edges nor demote OFFICIAL ones', async () => {
    const s = await clanWith('f1');
    const ed = await h.user('f1_ed');
    await s.grant(ed.email, 'EDITOR');
    const [x, y] = [await s.person(s.admin.token, 'X'), await s.person(s.admin.token, 'Y')];
    expect((await post(ed.token, `/clans/${s.clan}/relationships`, { type: 'PARENT_CHILD', personA: x, personB: y, certainty: 'OFFICIAL' })).status).toBe(403);
    const r = await post(s.admin.token, `/clans/${s.clan}/relationships`, { type: 'PARENT_CHILD', personA: x, personB: y, certainty: 'OFFICIAL' });
    expect(r.status).toBe(201);
    expect((await post(ed.token, `/clans/${s.clan}/relationships/${r.json.id}/certainty`, { certainty: 'DISPUTED', reason: 'x' })).status).toBe(403);
  });
});

describe('F2: admin grants are bounded by the issuer and can be revoked in cascade', () => {
  it('grants issued by a temporary admin expire with it; cascade revocation removes appointed admins', async () => {
    const s = await clanWith('f2');
    const temp = await h.user('f2_temp'), sock = await h.user('f2_sock');
    const exp = new Date(Date.now() + 3600_000).toISOString();
    expect((await s.grant(temp.email, 'CLAN_ADMIN', null, { expiresAt: exp })).status).toBe(201);
    const g = await post(temp.token, `/clans/${s.clan}/grants`, { subjectEmail: sock.email, role: 'CLAN_ADMIN' });
    expect(g.status).toBe(201);
    expect(new Date(g.json.expiresAt).toISOString()).toBe(exp); // capped at the issuer's expiry
    const all = (await h.call(s.admin.token, 'GET', `/clans/${s.clan}/grants`)).json;
    const tempGrant = all.find((x: any) => x.subjectId === temp.id);
    expect((await post(s.admin.token, `/clans/${s.clan}/grants/${tempGrant.id}/revoke`, { cascadeAdmins: true, reason: 'misuse' })).status).toBe(204);
    expect((await h.call(sock.token, 'GET', `/clans/${s.clan}/persons`)).status).toBe(404);
  });
});

describe('F3: email ownership', () => {
  it('unverified accounts cannot receive grants by email or accept email-restricted invitations', async () => {
    const s = await clanWith('f3');
    const squatter = await h.user('f3_victim', { verify: false });
    expect((await s.grant(squatter.email, 'EDITOR')).json.error).toBe('verified_account_not_found');
    const inv = await post(s.admin.token, `/clans/${s.clan}/invitations`, { role: 'VIEWER', email: squatter.email });
    expect((await post(squatter.token, '/invitations/accept', { token: inv.json.token })).json.error).toBe('email_not_verified');
    // open-link invitations still work without verification
    const open = await post(s.admin.token, `/clans/${s.clan}/invitations`, { role: 'VIEWER' });
    expect((await post(squatter.token, '/invitations/accept', { token: open.json.token })).status).toBe(200);
    expect((await h.call(squatter.token, 'GET', '/me')).json.emailVerified).toBe(false);
  });

  it('verification tokens are single use', async () => {
    const u = await h.user('f3_single', { verify: false });
    const m = await h.db.query<any>("SELECT body FROM outbox WHERE recipient=$1 AND subject LIKE 'Xác nhận%'", [u.email]);
    const t = m.rows[0].body.match(/#\/verify\/([A-Za-z0-9_-]+)/)[1];
    expect((await post(null, '/auth/verify-email', { token: t })).status).toBe(204);
    expect((await post(null, '/auth/verify-email', { token: t })).status).toBe(410);
  });
});

describe('F4: delivered mail bodies are blanked', () => {
  it('no bearer link remains in the outbox after delivery', async () => {
    await h.user('f4');
    await deliverOutbox(h.db, { sendMail: async () => undefined }, 'x@example.test', new Date(), 10_000);
    const left = await h.db.query<any>("SELECT count(*)::int AS n FROM outbox WHERE sent_at IS NOT NULL AND body <> ''");
    expect(left.rows[0].n).toBe(0);
  });
});

describe('F5/F9: relationship probing and cross-branch parentage', () => {
  it('branch-scoped users get a generic conflict, and need edit rights on the child for parentage', async () => {
    const s = await clanWith('f5');
    const ed = await h.user('f5_ed');
    await s.grant(ed.email, 'EDITOR', s.A);
    await s.grant(ed.email, 'VIEWER', s.B);
    const a = await s.person(s.admin.token, 'a', { branchId: s.A });
    const hidden = await s.person(s.admin.token, 'hidden', { branchId: (await post(s.admin.token, `/clans/${s.clan}/branches`, { name: 'H' })).json.id });
    const b = await s.person(s.admin.token, 'b', { branchId: s.A });
    await post(s.admin.token, `/clans/${s.clan}/relationships`, { type: 'PARENT_CHILD', personA: a, personB: hidden });
    await post(s.admin.token, `/clans/${s.clan}/relationships`, { type: 'PARENT_CHILD', personA: hidden, personB: b });
    // a -> hidden -> b ; ed tries b -> a (a cycle through a hidden person)
    const r = await post(ed.token, `/clans/${s.clan}/relationships`, { type: 'PARENT_CHILD', personA: b, personB: a });
    expect(r.json.error).toBe('relationship_conflict');
    // parentage of a branch-B child needs edit rights in B
    const childB = await s.person(s.admin.token, 'childB', { branchId: s.B });
    expect((await post(ed.token, `/clans/${s.clan}/relationships`, { type: 'PARENT_CHILD', personA: a, personB: childB })).status).toBe(403);
    // but a marriage across branches is allowed with edit rights on one side
    expect((await post(ed.token, `/clans/${s.clan}/relationships`, { type: 'SPOUSE', personA: a, personB: childB, subtype: 'MARRIAGE' })).status).toBe(201);
  });
});

describe('F6: sources are filtered by visibility', () => {
  it('sources cited only for persons in other branches are not listed', async () => {
    const s = await clanWith('f6');
    const v = await h.user('f6_v');
    await s.grant(v.email, 'VIEWER', s.A);
    const pB = await s.person(s.admin.token, 'B person', { branchId: s.B });
    const src = (await post(s.admin.token, `/clans/${s.clan}/sources`, { kind: 'CIVIL_RECORD', title: 'Giấy khai sinh người chi B' })).json.id;
    await post(s.admin.token, `/clans/${s.clan}/persons/${pB}/claims`, { field: 'OCCUPATION', value: { text: 'x' }, sources: [{ sourceId: src }] });
    expect((await h.call(v.token, 'GET', `/clans/${s.clan}/sources`)).json).toEqual([]);
    expect((await h.call(s.admin.token, 'GET', `/clans/${s.clan}/sources`)).json).toHaveLength(1);
  });
});

describe('F7: uploads are authenticated before the body is read', () => {
  it('unauthenticated upload is rejected with 401', async () => {
    const res = await h.app.inject({ method: 'POST', url: '/clans/00000000-0000-0000-0000-000000000000/media', payload: Buffer.alloc(1024), headers: { 'content-type': 'application/octet-stream' } });
    expect(res.statusCode).toBe(401);
  });
});

describe('F8: per-account reset throttle', () => {
  it('at most 3 reset mails per hour per account', async () => {
    const u = await h.user('f8');
    for (let i = 0; i < 5; i++) await post(null, '/auth/password-reset/request', { email: u.email });
    const n = await h.db.query<any>("SELECT count(*)::int AS n FROM outbox WHERE recipient=$1 AND subject LIKE 'Đặt lại%'", [u.email]);
    expect(n.rows[0].n).toBe(3);
  });
});

describe('F10/F12/F13', () => {
  it('review queue only contains the reviewer scope; evidence on official claims needs review; audit paginates; subjects have no line breaks', async () => {
    const s = await clanWith('f10');
    const m = await h.user('f10_m');
    await s.grant(m.email, 'BRANCH_MANAGER', s.A);
    const pA = await s.person(s.admin.token, 'pa', { branchId: s.A });
    const pB = await s.person(s.admin.token, 'pb', { branchId: s.B });
    await post(s.admin.token, `/clans/${s.clan}/persons/${pB}/claims`, { field: 'OCCUPATION', value: { text: 'b' } });
    const cA = (await post(m.token, `/clans/${s.clan}/persons/${pA}/claims`, { field: 'OCCUPATION', value: { text: 'a' } })).json.id;
    expect((await h.call(m.token, 'GET', `/clans/${s.clan}/review-queue`)).json.map((x: any) => x.id)).toEqual([cA]);
    const contributor = await h.user('f10_c');
    await s.grant(contributor.email, 'CONTRIBUTOR', s.A);
    const own = (await post(contributor.token, `/clans/${s.clan}/persons/${pA}/claims`, { field: 'BIRTH_PLACE', value: { text: 'Huế' } })).json.id;
    await post(m.token, `/clans/${s.clan}/claims/${own}/review`, { decision: 'APPROVE', reason: 'ok' });
    const src = (await post(contributor.token, `/clans/${s.clan}/sources`, { kind: 'ORAL', title: 'Lời kể' })).json.id;
    expect((await post(contributor.token, `/clans/${s.clan}/claims/${own}/evidence`, { sourceId: src })).status).toBe(403);
    const page1 = (await h.call(s.admin.token, 'GET', `/clans/${s.clan}/audit?limit=3`)).json;
    const page2 = (await h.call(s.admin.token, 'GET', `/clans/${s.clan}/audit?limit=3&before=${page1[2].id}`)).json;
    expect(page1).toHaveLength(3);
    expect(page2[0].id).toBeLessThan(page1[2].id);
    const evil = await h.user('f13');
    await h.call(evil.token, 'GET', '/me');
    await (h.app as any).fhKit.mailer.send('x@example.test', 'Line1\r\nBcc: attacker@example.test', 'b');
    const subj = await h.db.query<any>("SELECT subject FROM outbox WHERE recipient='x@example.test' ORDER BY id DESC LIMIT 1");
    expect(subj.rows[0].subject).not.toMatch(/[\r\n]/);
  });
});
