import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { harness, TINY_PNG, type Harness } from './harness.js';
import { lunarToSolar } from '@fh/core';
import { runMemorialReminders } from '../src/routes/memorials.js';

let h: Harness;
beforeAll(async () => { h = await harness(); });
afterAll(async () => { await h?.close(); });

const post = (t: string, url: string, body?: unknown) => h.call(t, 'POST', url, body ?? {});
const get = (t: string, url: string) => h.call(t, 'GET', url);

async function setup(prefix: string) {
  const admin = await h.user(`${prefix}_admin`), member = await h.user(`${prefix}_member`), outsider = await h.user(`${prefix}_out`);
  const clan = (await post(admin.token, '/clans', { name: `Họ ${prefix}` })).json.id as string;
  const A = (await post(admin.token, `/clans/${clan}/branches`, { name: 'Chi A' })).json.id as string;
  const B = (await post(admin.token, `/clans/${clan}/branches`, { name: 'Chi B' })).json.id as string;
  const person = async (t: string, fullName: string, extra: object = {}) => {
    const r = await post(t, `/clans/${clan}/persons`, { fullName, ...extra });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    return r.json.id as string;
  };
  const grant = (email: string, role: string, branchId: string | null = null) =>
    post(admin.token, `/clans/${clan}/grants`, { subjectEmail: email, role, branchId });
  return { admin, member, outsider, clan, A, B, person, grant };
}

describe('claims, evidence and official facts', () => {
  it('multiple claims coexist; approval supersedes without overwriting; full trail retained', async () => {
    const s = await setup('cl1');
    await s.grant(s.member.email, 'CONTRIBUTOR', s.A);
    const p = await s.person(s.admin.token, 'Nguyễn Văn Tổ', { branchId: s.A });
    const book = await post(s.member.token, `/clans/${s.clan}/sources`, { kind: 'GENEALOGY_BOOK', title: 'Gia phả viết tay 1950' });
    expect(book.status).toBe(201);
    const doc = await post(s.admin.token, `/clans/${s.clan}/sources`, { kind: 'CIVIL_RECORD', title: 'Giấy khai sinh' });

    const c1 = await post(s.member.token, `/clans/${s.clan}/persons/${p}/claims`, {
      field: 'BIRTH_DATE', value: { date: { calendar: 'SOLAR', year: 1912, qualifier: 'ABOUT' } }, confidence: 'REPORTED',
      sources: [{ sourceId: book.json.id }],
    });
    expect(c1.status, JSON.stringify(c1.json)).toBe(201);
    expect(c1.json.status).toBe('PROPOSED');
    const c2 = await post(s.member.token, `/clans/${s.clan}/persons/${p}/claims`, {
      field: 'BIRTH_DATE', value: { date: { calendar: 'SOLAR', year: 1914, month: 3, day: 2 } }, confidence: 'PENDING_VERIFICATION',
      sources: [{ sourceId: doc.json.id }],
    });
    // contributor cannot approve
    expect((await post(s.member.token, `/clans/${s.clan}/claims/${c1.json.id}/review`, { decision: 'APPROVE', reason: 'x' })).status).toBe(403);
    // review requires a reason
    expect((await post(s.admin.token, `/clans/${s.clan}/claims/${c1.json.id}/review`, { decision: 'APPROVE' })).status).toBe(400);
    expect((await post(s.admin.token, `/clans/${s.clan}/claims/${c1.json.id}/review`, { decision: 'APPROVE', reason: 'Theo gia phả' })).json.status).toBe('OFFICIAL');
    let facts = (await get(s.member.token, `/clans/${s.clan}/persons/${p}/facts`)).json;
    expect(facts.BIRTH_DATE.official.claimId).toBe(c1.json.id);
    expect(facts.BIRTH_DATE.state).toBe('DISPUTED'); // c2 pending with a different value

    expect((await post(s.admin.token, `/clans/${s.clan}/claims/${c2.json.id}/review`, { decision: 'APPROVE', reason: 'Giấy tờ hộ tịch' })).status).toBe(200);
    const all = (await get(s.member.token, `/clans/${s.clan}/persons/${p}/claims`)).json;
    const old = all.find((x: any) => x.id === c1.json.id);
    expect(old.status).toBe('SUPERSEDED');
    expect(old.supersededBy).toBe(c2.json.id);
    expect(old.value.date.year).toBe(1912); // historical value preserved
    expect(old.evidence[0].title).toBe('Gia phả viết tay 1950');
    expect(all.find((x: any) => x.id === c2.json.id).reviews[0].reason).toBe('Giấy tờ hộ tịch');
    facts = (await get(s.member.token, `/clans/${s.clan}/persons/${p}/facts`)).json;
    expect(facts.BIRTH_DATE).toMatchObject({ state: 'OFFICIAL', pendingCount: 0 });
    // superseded and official claims cannot be reviewed again or changed in the database
    expect((await post(s.admin.token, `/clans/${s.clan}/claims/${c1.json.id}/review`, { decision: 'APPROVE', reason: 'again' })).status).toBe(409);
    await expect(h.db.query("UPDATE claims SET value = '{\"x\":1}' WHERE id = $1", [c2.json.id])).rejects.toThrow(/immutable/);
    await expect(h.db.query("UPDATE claims SET status = 'PROPOSED' WHERE id = $1", [c2.json.id])).rejects.toThrow(/illegal claim transition/);
    await expect(h.db.query('DELETE FROM claims WHERE id = $1', [c2.json.id])).rejects.toThrow(/cannot be deleted/);
    // the database refuses two official values for one field
    await expect(h.db.query("UPDATE claims SET status='OFFICIAL' WHERE id=$1", [c1.json.id])).rejects.toThrow();
    const audit = (await get(s.admin.token, `/clans/${s.clan}/audit`)).json;
    const approvals = audit.filter((a: any) => a.action === 'claim.approve');
    expect(approvals).toHaveLength(2);
    expect(approvals[0].before.officialClaim).toBe(c1.json.id);
  });

  it('personal claims stay private; lifecycle transitions are enforced', async () => {
    const s = await setup('cl2');
    await s.grant(s.member.email, 'CONTRIBUTOR');
    const p = await s.person(s.admin.token, 'Trần Thị B');
    const mine = await post(s.member.token, `/clans/${s.clan}/persons/${p}/claims`, { field: 'OCCUPATION', value: { text: 'Thầy đồ (chưa chắc)' }, status: 'PERSONAL', confidence: 'UNCERTAIN' });
    expect(mine.json.status).toBe('PERSONAL');
    expect((await get(s.admin.token, `/clans/${s.clan}/persons/${p}/claims`)).json).toEqual([]);
    expect((await get(s.admin.token, `/clans/${s.clan}/review-queue`)).json).toEqual([]);
    expect((await post(s.admin.token, `/clans/${s.clan}/claims/${mine.json.id}/review`, { decision: 'APPROVE', reason: 'x' })).status).toBe(404);
    expect(JSON.stringify((await get(s.admin.token, `/clans/${s.clan}/audit`)).json)).not.toContain('Thầy đồ');
    // the owner can still edit the value while personal (DB permits), but not after submission
    expect((await post(s.admin.token, `/clans/${s.clan}/claims/${mine.json.id}/submit`)).status).toBe(404);
    expect((await post(s.member.token, `/clans/${s.clan}/claims/${mine.json.id}/submit`)).json.status).toBe('PROPOSED');
    expect((await get(s.admin.token, `/clans/${s.clan}/review-queue`)).json).toHaveLength(1);
    expect((await post(s.member.token, `/clans/${s.clan}/claims/${mine.json.id}/withdraw`)).json.status).toBe('WITHDRAWN');
    expect((await post(s.member.token, `/clans/${s.clan}/claims/${mine.json.id}/withdraw`)).status).toBe(409);
    expect((await post(s.member.token, `/clans/${s.clan}/claims/${mine.json.id}/submit`)).json.status).toBe('PROPOSED');
    expect((await post(s.admin.token, `/clans/${s.clan}/claims/${mine.json.id}/review`, { decision: 'REJECT', reason: 'Không có nguồn' })).json.status).toBe('REJECTED');
    expect((await get(s.admin.token, `/clans/${s.clan}/persons/${p}/claims`)).json).toEqual([]); // rejected -> author only
    expect((await get(s.member.token, `/clans/${s.clan}/persons/${p}/claims`)).json[0].reviews[0].reason).toBe('Không có nguồn');
  });

  it('validates values: impossible dates and leap months are rejected; editors approve in one traceable step', async () => {
    const s = await setup('cl3');
    const p = await s.person(s.admin.token, 'Lê Văn C');
    const bad = await post(s.admin.token, `/clans/${s.clan}/persons/${p}/claims`, { field: 'DEATH_DATE', value: { date: { calendar: 'LUNAR', year: 2021, month: 4, day: 1, leap: true } } });
    expect(bad.status).toBe(422);
    expect((await post(s.admin.token, `/clans/${s.clan}/persons/${p}/claims`, { field: 'SEX', value: { sex: 'ROBOT' } })).status).toBe(400);
    const ok = await post(s.admin.token, `/clans/${s.clan}/persons/${p}/claims`, {
      field: 'DEATH_DATE', value: { date: { calendar: 'LUNAR', year: 1990, month: 12, day: 3, original: 'mùng 3 tháng Chạp năm Canh Ngọ' } },
      confidence: 'VERIFIED', approveReason: 'Bia mộ',
    });
    expect(ok.json.status).toBe('OFFICIAL');
    const person = (await get(s.admin.token, `/clans/${s.clan}/persons/${p}`)).json;
    expect(person.isDeceased).toBe(true);
    const name = await post(s.admin.token, `/clans/${s.clan}/persons/${p}/claims`, { field: 'FULL_NAME', value: { text: 'Lê Văn Cường' }, approveReason: 'Sửa chính tả' });
    expect(name.json.status).toBe('OFFICIAL');
    expect((await get(s.admin.token, `/clans/${s.clan}/persons/${p}`)).json.fullName).toBe('Lê Văn Cường');
  });

  it('claims cannot cross branches or clans', async () => {
    const s = await setup('cl4');
    await s.grant(s.member.email, 'BRANCH_MANAGER', s.A);
    const inB = await s.person(s.admin.token, 'Người chi B', { branchId: s.B });
    expect((await post(s.member.token, `/clans/${s.clan}/persons/${inB}/claims`, { field: 'OCCUPATION', value: { text: 'x' } })).status).toBe(404);
    const c = await post(s.admin.token, `/clans/${s.clan}/persons/${inB}/claims`, { field: 'OCCUPATION', value: { text: 'Nông dân' } });
    expect((await post(s.member.token, `/clans/${s.clan}/claims/${c.json.id}/review`, { decision: 'APPROVE', reason: 'x' })).status).toBe(404);
    expect((await post(s.outsider.token, `/clans/${s.clan}/claims/${c.json.id}/review`, { decision: 'APPROVE', reason: 'x' })).status).toBe(404);
  });
});

describe('invitations', () => {
  it('full lifecycle: create, preview, accept (idempotent), reuse blocked, person link verified', async () => {
    const s = await setup('inv1');
    const p = await s.person(s.admin.token, 'Nguyễn Văn Cháu', { branchId: s.A });
    const inv = await post(s.admin.token, `/clans/${s.clan}/invitations`, { role: 'EDITOR', branchId: s.A, email: s.member.email, personId: p });
    expect(inv.status).toBe(201);
    expect(inv.json.url).toContain('/#/invite/');
    const outbox = await h.db.query<any>("SELECT * FROM outbox WHERE recipient=$1 AND subject LIKE 'Lời mời%'", [s.member.email]);
    expect(outbox.rows[0].body).toContain(inv.json.token);
    // token is not stored in plaintext
    const row = await h.db.query<any>('SELECT token_hash FROM invitations WHERE id=$1', [inv.json.id]);
    expect(row.rows[0].token_hash).not.toBe(inv.json.token);
    // preview is public but minimal
    const pv = await h.call(null, 'POST', '/invitations/preview', { token: inv.json.token });
    expect(pv.json).toMatchObject({ clanName: 'Họ inv1', role: 'EDITOR', branchName: 'Chi A', status: 'PENDING', restrictedToEmail: true });
    expect(JSON.stringify(pv.json)).not.toContain(s.member.email);
    // QR/link alone does not grant access: unauthenticated accept is refused
    expect((await h.call(null, 'POST', '/invitations/accept', { token: inv.json.token })).status).toBe(401);
    // email-restricted invitation refuses other accounts
    expect((await post(s.outsider.token, '/invitations/accept', { token: inv.json.token })).status).toBe(403);
    const acc = await post(s.member.token, '/invitations/accept', { token: inv.json.token });
    expect(acc.status).toBe(200);
    expect(acc.json.personLinkId).toBeTruthy();
    expect((await post(s.member.token, '/invitations/accept', { token: inv.json.token })).json.alreadyAccepted).toBe(true);
    expect((await post(s.outsider.token, '/invitations/accept', { token: inv.json.token })).json.error).toBe('invitation_used');
    const grants = (await get(s.admin.token, `/clans/${s.clan}/grants`)).json.filter((g: any) => g.subjectId === s.member.id);
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ role: 'EDITOR', branchId: s.A, effective: true });
    const links = (await get(s.member.token, `/clans/${s.clan}/person-links`)).json;
    expect(links[0]).toMatchObject({ personId: p, status: 'VERIFIED' });
    // member can edit in A now
    await s.person(s.member.token, 'Con cháu', { branchId: s.A });
  });

  it('open links are single-use, revocable, expire, and cannot exceed the inviter authority', async () => {
    const s = await setup('inv2');
    await s.grant(s.member.email, 'BRANCH_MANAGER', s.A);
    // escalation via invitation
    expect((await post(s.member.token, `/clans/${s.clan}/invitations`, { role: 'CLAN_ADMIN' })).status).toBe(403);
    expect((await post(s.member.token, `/clans/${s.clan}/invitations`, { role: 'EDITOR', branchId: s.B })).status).toBe(403);
    const open = await post(s.member.token, `/clans/${s.clan}/invitations`, { role: 'VIEWER', branchId: s.A });
    expect(open.status).toBe(201);
    const u1 = await h.user('inv2_u1'), u2 = await h.user('inv2_u2'), u3 = await h.user('inv2_u3');
    expect((await post(u1.token, '/invitations/accept', { token: open.json.token })).status).toBe(200);
    expect((await post(u2.token, '/invitations/accept', { token: open.json.token })).status).toBe(410);
    // revoked
    const r = await post(s.member.token, `/clans/${s.clan}/invitations`, { role: 'VIEWER', branchId: s.A });
    expect((await post(s.member.token, `/clans/${s.clan}/invitations/${r.json.id}/revoke`)).status).toBe(204);
    expect((await post(u2.token, '/invitations/accept', { token: r.json.token })).json.error).toBe('invitation_revoked');
    // expired
    const e = await post(s.member.token, `/clans/${s.clan}/invitations`, { role: 'VIEWER', branchId: s.A });
    await h.db.query("UPDATE invitations SET expires_at = now() - interval '1 minute' WHERE id=$1", [e.json.id]);
    expect((await post(u2.token, '/invitations/accept', { token: e.json.token })).json.error).toBe('invitation_expired');
    // inviter loses authority before acceptance -> invitation is dead
    const late = await post(s.member.token, `/clans/${s.clan}/invitations`, { role: 'VIEWER', branchId: s.A });
    const mgrGrant = (await get(s.admin.token, `/clans/${s.clan}/grants`)).json.find((g: any) => g.subjectId === s.member.id);
    expect((await post(s.admin.token, `/clans/${s.clan}/grants/${mgrGrant.id}/revoke`)).status).toBe(204);
    expect((await post(u3.token, '/invitations/accept', { token: late.json.token })).json.error).toBe('inviter_lost_authority');
    // and u1, who joined through the manager's delegation, lost access too (cascade)
    expect((await get(u1.token, `/clans/${s.clan}/persons`)).status).toBe(404);
    // decline
    const d = await post(s.admin.token, `/clans/${s.clan}/invitations`, { role: 'VIEWER' });
    expect((await h.call(null, 'POST', '/invitations/decline', { token: d.json.token })).status).toBe(204);
    expect((await post(u2.token, '/invitations/accept', { token: d.json.token })).json.error).toBe('invitation_declined');
    // unknown token
    expect((await post(u2.token, '/invitations/accept', { token: 'x'.repeat(43) })).status).toBe(404);
  });

  it('an open (forwardable) invitation link naming a person only creates a pending identity link', async () => {
    const s = await setup('inv5');
    const p = await s.person(s.admin.token, 'Người được mời');
    const open = await post(s.admin.token, `/clans/${s.clan}/invitations`, { role: 'VIEWER', personId: p });
    const acc = await post(s.outsider.token, '/invitations/accept', { token: open.json.token });
    expect(acc.status).toBe(200);
    const links = (await get(s.admin.token, `/clans/${s.clan}/person-links`)).json;
    expect(links.find((l: any) => l.personId === p).status).toBe('PENDING');
  });

  it('accepting while already holding a stronger grant does not create a duplicate grant', async () => {
    const s = await setup('inv3');
    await s.grant(s.member.email, 'EDITOR');
    const inv = await post(s.admin.token, `/clans/${s.clan}/invitations`, { role: 'VIEWER', branchId: s.A });
    expect((await post(s.member.token, '/invitations/accept', { token: inv.json.token })).status).toBe(200);
    expect((await get(s.admin.token, `/clans/${s.clan}/grants`)).json.filter((g: any) => g.subjectId === s.member.id)).toHaveLength(1);
  });

  it('identity link requests need verification by an editor, not the requester', async () => {
    const s = await setup('inv4');
    await s.grant(s.member.email, 'EDITOR', s.A);
    const p = await s.person(s.admin.token, 'Tôi', { branchId: s.A });
    const req = await post(s.member.token, `/clans/${s.clan}/persons/${p}/link-requests`);
    expect(req.status).toBe(201);
    expect((await post(s.member.token, `/clans/${s.clan}/person-links/${req.json.id}/decide`, { decision: 'VERIFIED' })).status).toBe(403);
    expect((await post(s.admin.token, `/clans/${s.clan}/person-links/${req.json.id}/decide`, { decision: 'VERIFIED' })).json.status).toBe('VERIFIED');
    const other = await h.user('inv4_other');
    await s.grant(other.email, 'VIEWER');
    expect((await post(other.token, `/clans/${s.clan}/persons/${p}/link-requests`)).status).toBe(409);
  });
});

describe('memorials and lunar calendar', () => {
  it('derives memorial from the official death date and lists upcoming occurrences with explicit adjustments', async () => {
    const s = await setup('mem1');
    const p = await s.person(s.admin.token, 'Cụ Tổ');
    expect((await h.call(s.admin.token, 'PUT' as any, `/clans/${s.clan}/persons/${p}/memorial`, { source: 'DEATH_CLAIM' })).json.error).toBe('no_official_death_date');
    await post(s.admin.token, `/clans/${s.clan}/persons/${p}/claims`, {
      field: 'DEATH_DATE', value: { date: { calendar: 'SOLAR', year: 2020, month: 5, day: 23 } }, approveReason: 'Giấy chứng tử',
    });
    const m = await h.call(s.admin.token, 'PUT' as any, `/clans/${s.clan}/persons/${p}/memorial`, { source: 'DEATH_CLAIM' });
    expect(m.status, JSON.stringify(m.json)).toBe(200);
    expect(m.json).toMatchObject({ lunarMonth: 4, lunarDay: 1, lunarLeap: true, leapPolicy: 'REGULAR_MONTH' });
    const up = (await get(s.admin.token, `/clans/${s.clan}/memorials/upcoming?from=2024-01-01&days=366`)).json;
    expect(up).toHaveLength(1);
    expect(up[0]).toMatchObject({ personName: 'Cụ Tổ', adjustment: 'LEAP_TO_REGULAR_MONTH', solarDate: '2024-05-08' });
    // manual memorial for another person, visible only through person visibility
    const priv = await s.person(s.admin.token, 'Riêng tư', { state: 'PERSONAL' });
    expect((await h.call(s.admin.token, 'PUT' as any, `/clans/${s.clan}/persons/${priv}/memorial`, { source: 'MANUAL', lunarMonth: 1, lunarDay: 1 })).status).toBe(422);
  });

  it('reminders go only to subscribers who can still see the person, once per occurrence', async () => {
    const s = await setup('mem2');
    await s.grant(s.member.email, 'VIEWER', s.A);
    const pA = await s.person(s.admin.token, 'Ông chi A', { branchId: s.A });
    const pB = await s.person(s.admin.token, 'Ông chi B', { branchId: s.B });
    for (const p of [pA, pB]) await h.call(s.admin.token, 'PUT' as any, `/clans/${s.clan}/persons/${p}/memorial`, { source: 'MANUAL', lunarMonth: 8, lunarDay: 15 });
    expect((await h.call(s.member.token, 'PUT' as any, `/clans/${s.clan}/reminders`, { enabled: true, daysBefore: 5 })).status).toBe(200);
    // 2024-09-14 Vietnam time; Trung Thu (15/8) is 2024-09-17
    const kit = { ...(h.app as any).fhKit, now: () => new Date('2024-09-13T20:00:00Z'), mailer: { send: async (to: string, subject: string) => { sent.push({ to, subject }); } } };
    const sent: Array<{ to: string; subject: string }> = [];
    expect(await runMemorialReminders(kit)).toBe(1);
    expect(sent[0]!.subject).toContain('Ông chi A');
    expect(sent[0]!.subject).toContain('2024-09-17');
    expect(await runMemorialReminders(kit)).toBe(0); // idempotent
  });
});

describe('graves and location privacy', () => {
  it('exact coordinates only for authorised users; approximate or hidden otherwise', async () => {
    const s = await setup('gr1');
    await s.grant(s.member.email, 'VIEWER');
    const p = await s.person(s.admin.token, 'Cụ Bà');
    const g = await post(s.admin.token, `/clans/${s.clan}/graves`, {
      cemetery: 'Nghĩa trang làng', latitude: 21.028511, longitude: 105.804817, accuracyM: 5,
      accessInstructions: 'Đi qua cổng chùa, rẽ trái', personIds: [p],
    });
    expect(g.status, JSON.stringify(g.json)).toBe(201);
    expect(g.json.location).toMatchObject({ latitude: 21.028511, precision: 'EXACT' });
    const v = (await get(s.member.token, `/clans/${s.clan}/graves/${g.json.id}`)).json;
    expect(v.location).toMatchObject({ latitude: 21.03, longitude: 105.8, precision: 'APPROXIMATE', directionsUrl: null });
    expect(v.accessInstructions).toBeNull();
    expect(JSON.stringify(v)).not.toContain('21.028511');
    await h.call(s.admin.token, 'PATCH' as any, `/clans/${s.clan}/graves/${g.json.id}`, { locationVisibility: 'HIDDEN' });
    expect((await get(s.member.token, `/clans/${s.clan}/graves/${g.json.id}`)).json.location).toBeNull();
    await h.call(s.admin.token, 'PATCH' as any, `/clans/${s.clan}/graves/${g.json.id}`, { locationVisibility: 'MEMBERS' });
    expect((await get(s.member.token, `/clans/${s.clan}/graves/${g.json.id}`)).json.location.precision).toBe('EXACT');
    // audit never contains coordinates
    expect(JSON.stringify((await get(s.admin.token, `/clans/${s.clan}/audit`)).json)).not.toContain('21.028511');
    // viewer cannot create; outsider cannot read
    expect((await post(s.member.token, `/clans/${s.clan}/graves`, { cemetery: 'x' })).status).toBe(403);
    expect((await get(s.outsider.token, `/clans/${s.clan}/graves/${g.json.id}`)).status).toBe(404);
    expect((await get(s.member.token, `/clans/${s.clan}/persons/${p}/graves`)).json).toHaveLength(1);
  });

  it('relocation keeps history and old coordinates hidden from non-exact readers', async () => {
    const s = await setup('gr2');
    await s.grant(s.member.email, 'VIEWER');
    const g1 = (await post(s.admin.token, `/clans/${s.clan}/graves`, { cemetery: 'Cũ', latitude: 10.5, longitude: 106.5 })).json.id;
    const g2 = (await post(s.admin.token, `/clans/${s.clan}/graves`, { cemetery: 'Mới', latitude: 10.7, longitude: 106.7 })).json.id;
    expect((await post(s.admin.token, `/clans/${s.clan}/graves/${g1}/events`, { kind: 'RELOCATION', relocatedTo: g2, eventDate: { calendar: 'LUNAR', year: 2015, month: 12 } })).status).toBe(204);
    await h.call(s.admin.token, 'PATCH' as any, `/clans/${s.clan}/graves/${g2}`, { latitude: 10.75, longitude: 106.75 });
    const old = (await get(s.member.token, `/clans/${s.clan}/graves/${g1}`)).json;
    expect(old).toMatchObject({ status: 'RELOCATED', relocatedTo: g2 });
    const g2v = (await get(s.member.token, `/clans/${s.clan}/graves/${g2}`)).json;
    expect(JSON.stringify(g2v)).not.toContain('10.7,');
    expect(g2v.events.find((e: any) => e.kind === 'LOCATION_CHANGE').note).toBe('');
    const g2a = (await get(s.admin.token, `/clans/${s.clan}/graves/${g2}`)).json;
    expect(g2a.events.find((e: any) => e.kind === 'LOCATION_CHANGE').note).toContain('10.7');
    expect((await post(s.admin.token, `/clans/${s.clan}/graves`, { latitude: 10 })).status).toBe(422);
  });
});

describe('media archive', () => {
  const PNG = TINY_PNG;
  const upload = (t: string, url: string, body: Buffer) =>
    h.app.inject({ method: 'POST', url, payload: body, headers: { authorization: `Bearer ${t}`, 'content-type': 'application/octet-stream' } });

  it('validates content, enforces access per file, and serves safely', async () => {
    const s = await setup('md1');
    await s.grant(s.member.email, 'VIEWER', s.A);
    const pB = await s.person(s.admin.token, 'Ảnh chi B', { branchId: s.B });
    const up = await upload(s.admin.token, `/clans/${s.clan}/media?title=${encodeURIComponent('Ảnh cưới')}&personId=${pB}&filename=a.png`, PNG);
    expect(up.statusCode, up.body).toBe(201);
    const m = JSON.parse(up.body);
    expect(m).toMatchObject({ kind: 'IMAGE', mime: 'image/png', branchId: s.B });
    const html = await upload(s.admin.token, `/clans/${s.clan}/media`, Buffer.from('<html><script>alert(1)</script></html>'));
    expect(html.statusCode).toBe(415);
    const svg = await upload(s.admin.token, `/clans/${s.clan}/media`, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'));
    expect(svg.statusCode).toBe(415);
    const dl = await h.app.inject({ method: 'GET', url: m.contentUrl, headers: { authorization: `Bearer ${s.admin.token}` } });
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
    expect(String(dl.headers['content-security-policy'])).toContain('sandbox');
    // default is the metadata-free display copy; the original is byte-identical for the uploader
    expect(dl.headers['content-type']).toBe('image/png');
    const orig = await h.app.inject({ method: 'GET', url: m.contentUrl + '?variant=original', headers: { authorization: `Bearer ${s.admin.token}` } });
    expect(orig.rawPayload.equals(PNG)).toBe(true);
    // branch A viewer cannot fetch branch B media (IDOR), outsider neither
    expect((await h.app.inject({ method: 'GET', url: m.contentUrl, headers: { authorization: `Bearer ${s.member.token}` } })).statusCode).toBe(404);
    expect((await h.app.inject({ method: 'GET', url: m.contentUrl, headers: { authorization: `Bearer ${s.outsider.token}` } })).statusCode).toBe(404);
    expect((await h.app.inject({ method: 'GET', url: m.contentUrl })).statusCode).toBe(401);
    expect((await get(s.member.token, `/clans/${s.clan}/media`)).json).toEqual([]);
    // viewer cannot upload shared media
    expect((await upload(s.member.token, `/clans/${s.clan}/media?branchId=${s.A}`, PNG)).statusCode).toBe(403);
    // personal media: only the owner
    const mine = JSON.parse((await upload(s.member.token, `/clans/${s.clan}/media?visibility=PERSONAL`, PNG)).body);
    expect((await h.app.inject({ method: 'GET', url: mine.contentUrl, headers: { authorization: `Bearer ${s.admin.token}` } })).statusCode).toBe(404);
    expect((await h.app.inject({ method: 'GET', url: mine.contentUrl, headers: { authorization: `Bearer ${s.member.token}` } })).statusCode).toBe(200);
    // soft delete stops serving
    expect((await h.app.inject({ method: 'DELETE', url: `/clans/${s.clan}/media/${m.id}`, headers: { authorization: `Bearer ${s.admin.token}` } })).statusCode).toBe(204);
    expect((await h.app.inject({ method: 'GET', url: m.contentUrl, headers: { authorization: `Bearer ${s.admin.token}` } })).statusCode).toBe(404);
  });

  it('uploader of shared media loses access when their scope no longer covers it (regression)', async () => {
    const s = await setup('md3');
    const g = await s.grant(s.member.email, 'CONTRIBUTOR', s.A);
    const up = JSON.parse((await upload(s.member.token, `/clans/${s.clan}/media?branchId=${s.A}`, PNG)).body);
    expect((await h.app.inject({ method: 'GET', url: up.contentUrl, headers: { authorization: `Bearer ${s.member.token}` } })).statusCode).toBe(200);
    await h.db.query('UPDATE media SET branch_id=$2 WHERE id=$1', [up.id, s.B]); // moved to branch B
    expect((await h.app.inject({ method: 'GET', url: up.contentUrl, headers: { authorization: `Bearer ${s.member.token}` } })).statusCode).toBe(404);
    expect(g.status).toBe(201);
  });

  it('rejects oversized uploads', async () => {
    const s = await setup('md2');
    const big = Buffer.concat([PNG, Buffer.alloc(26 * 1024 * 1024)]);
    expect((await upload(s.admin.token, `/clans/${s.clan}/media`, big)).statusCode).toBe(413);
  });
});

describe('personal workspace notes', () => {
  it('private notes are owner-only; shared notes are visible to readers of the person', async () => {
    const s = await setup('nt1');
    await s.grant(s.member.email, 'CONTRIBUTOR');
    const p = await s.person(s.admin.token, 'Ông Nội');
    const priv = await post(s.member.token, `/clans/${s.clan}/notes`, { body: 'Bí mật: có thể là con nuôi', personId: p });
    expect(priv.json.visibility).toBe('PRIVATE');
    await post(s.member.token, `/clans/${s.clan}/notes`, { body: 'Ông thích cây cảnh', personId: p, visibility: 'SHARED' });
    const adminView = (await get(s.admin.token, `/clans/${s.clan}/persons/${p}/notes`)).json;
    expect(adminView.map((n: any) => n.body)).toEqual(['Ông thích cây cảnh']);
    expect((await get(s.admin.token, `/clans/${s.clan}/notes`)).json).toEqual([]);
    expect((await h.call(s.admin.token, 'PATCH' as any, `/clans/${s.clan}/notes/${priv.json.id}`, { body: 'hack' })).status).toBe(404);
    expect((await h.app.inject({ method: 'DELETE', url: `/clans/${s.clan}/notes/${priv.json.id}`, headers: { authorization: `Bearer ${s.admin.token}` } })).statusCode).toBe(404);
    for (const path of ['/audit', '/persons?q=con%20nu', '/export.ged']) {
      expect(JSON.stringify((await get(s.admin.token, `/clans/${s.clan}${path}`)).json)).not.toContain('con nuôi');
    }
  });
});

describe('GEDCOM export', () => {
  it('exports visible shared records only, withholds living persons details and personal records', async () => {
    const s = await setup('ex1');
    await s.grant(s.member.email, 'EDITOR');
    const dad = await s.person(s.admin.token, 'Nguyễn Văn Cha', { sex: 'MALE' });
    const mom = await s.person(s.admin.token, 'Trần Thị Mẹ', { sex: 'FEMALE' });
    const kid = await s.person(s.admin.token, 'Nguyễn Văn Con', { sex: 'MALE' });
    await s.person(s.member.token, 'Người Riêng Tư', { state: 'PERSONAL' });
    for (const [a, b] of [[dad, kid], [mom, kid]]) await post(s.admin.token, `/clans/${s.clan}/relationships`, { type: 'PARENT_CHILD', personA: a, personB: b, subtype: 'BIOLOGICAL' });
    await post(s.admin.token, `/clans/${s.clan}/relationships`, { type: 'SPOUSE', personA: dad, personB: mom, subtype: 'MARRIAGE' });
    await post(s.admin.token, `/clans/${s.clan}/persons/${dad}/claims`, { field: 'DEATH_DATE', value: { date: { calendar: 'LUNAR', year: 1990, month: 12, day: 3 } }, approveReason: 'bia' });
    await post(s.admin.token, `/clans/${s.clan}/persons/${kid}/claims`, { field: 'BIRTH_DATE', value: { date: { calendar: 'SOLAR', year: 1985, month: 1, day: 1 } }, approveReason: 'khai sinh' });
    for (const t of [s.admin.token, s.member.token]) {
      const ged = (await h.app.inject({ method: 'GET', url: `/clans/${s.clan}/export.ged`, headers: { authorization: `Bearer ${t}` } })).body;
      expect(ged).toContain('0 HEAD');
      expect(ged).toContain('1 NAME Nguyễn Văn Cha');
      expect(ged).not.toContain('Người Riêng Tư'); // never exported, even for the owner
      const s1 = lunarToSolar({ year: 1990, month: 12, day: 3, leap: false });
      const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][s1.month - 1];
      expect(ged).toContain(`1 DEAT\r\n2 DATE ${s1.day} ${MON} ${s1.year}\r\n2 NOTE Âm lịch: 3/12/1990`);
      expect(ged).not.toContain('1985'); // living person: details withheld
      expect(ged).toMatch(/0 @F\d+@ FAM\r\n1 HUSB @I1@\r\n1 WIFE @I2@\r\n1 CHIL @I3@/);
      expect(ged.trim().endsWith('0 TRLR')).toBe(true);
    }
  });
});
