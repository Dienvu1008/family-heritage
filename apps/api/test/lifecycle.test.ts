// Phase 3: personal workspace deletion and account deletion (anonymisation, cooling-off, blockers, legal hold).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processDeletionRequests } from '../src/lifecycle.js';
import { harness, TINY_PNG, type Harness } from './harness.js';

let h: Harness;
beforeAll(async () => { h = await harness(); });
afterAll(async () => { await h?.close(); });
const post = (t: string | null, url: string, body?: unknown) => h.call(t, 'POST', url, body ?? {});
const get = (t: string, url: string) => h.call(t, 'GET', url);
const PW = 'correct horse battery';

async function family(prefix: string) {
  const admin = await h.user(`${prefix}_admin`), member = await h.user(`${prefix}_member`);
  const clan = (await post(admin.token, '/clans', { name: `Họ ${prefix}` })).json.id;
  await post(admin.token, `/clans/${clan}/grants`, { subjectEmail: member.email, role: 'EDITOR' });
  const shared = (await post(member.token, `/clans/${clan}/persons`, { fullName: 'Ông Chung' })).json.id;
  const mine = (await post(member.token, `/clans/${clan}/persons`, { fullName: 'Nghiên cứu riêng', state: 'PERSONAL' })).json.id;
  await post(member.token, `/clans/${clan}/persons/${mine}/claims`, { field: 'OCCUPATION', value: { text: 'riêng' }, status: 'PERSONAL' });
  const draft = (await post(member.token, `/clans/${clan}/persons/${shared}/claims`, { field: 'BIRTH_PLACE', value: { text: 'nháp' }, status: 'PERSONAL' })).json.id;
  const proposal = (await post(member.token, `/clans/${clan}/persons/${shared}/claims`, { field: 'OCCUPATION', value: { text: 'thầy đồ' } })).json.id;
  const official = (await post(member.token, `/clans/${clan}/persons/${shared}/claims`, { field: 'DEATH_PLACE', value: { text: 'Huế' } })).json.id;
  await post(admin.token, `/clans/${clan}/claims/${official}/review`, { decision: 'APPROVE', reason: 'ok' });
  await post(member.token, `/clans/${clan}/notes`, { body: 'ghi chú riêng tư' });
  await post(member.token, `/clans/${clan}/notes`, { body: 'ghi chú chia sẻ', personId: shared, visibility: 'SHARED' });
  const media = (u: string) => h.app.inject({ method: 'POST', url: `/clans/${clan}/media?visibility=${u}`, payload: TINY_PNG, headers: { authorization: `Bearer ${member.token}`, 'content-type': 'application/octet-stream' } });
  await media('PERSONAL'); await media('SHARED');
  return { admin, member, clan, shared, mine, draft, proposal, official };
}

describe('personal workspace deletion', () => {
  it('dry-run reports exactly, deletion removes only personal items, shared history stays', async () => {
    const f = await family('ws');
    const dry = await post(f.member.token, `/clans/${f.clan}/workspace/delete`, {});
    expect(dry.json).toMatchObject({ dryRun: true, personalPersons: 1, personalClaims: 2, privateNotes: 1, personalMedia: 1 });
    expect((await get(f.member.token, `/clans/${f.clan}/persons/${f.mine}`)).status).toBe(200); // nothing changed
    expect((await post(f.member.token, `/clans/${f.clan}/workspace/delete`, { dryRun: false, password: 'wrong' })).json.error).toBe('invalid_password');
    const real = await post(f.member.token, `/clans/${f.clan}/workspace/delete`, { dryRun: false, password: PW });
    expect(real.json).toMatchObject({ dryRun: false, personalPersons: 1 });
    expect((await get(f.member.token, `/clans/${f.clan}/persons/${f.mine}`)).status).toBe(404);
    // the private note is gone; the shared note (a contribution to a shared record) stays
    expect((await get(f.member.token, `/clans/${f.clan}/notes`)).json.map((n: any) => n.visibility)).toEqual(['SHARED']);
    const claims = (await get(f.admin.token, `/clans/${f.clan}/persons/${f.shared}/claims`)).json.map((c: any) => c.id);
    expect(claims).toEqual(expect.arrayContaining([f.proposal, f.official]));
    expect((await get(f.member.token, `/clans/${f.clan}/persons/${f.shared}/notes`)).json).toHaveLength(1);
    const media = (await get(f.member.token, `/clans/${f.clan}/media`)).json;
    expect(media.map((m: any) => m.visibility)).toEqual(['SHARED']);
    // audit records the action, not the content
    const audit = (await get(f.admin.token, `/clans/${f.clan}/audit`)).json.find((a: any) => a.action === 'workspace.delete');
    expect(audit.after).toBeNull();
  });

  it('the database still refuses to delete submitted claims', async () => {
    const f = await family('ws2');
    await expect(h.db.query('DELETE FROM claims WHERE id=$1', [f.official])).rejects.toThrow(/cannot be deleted/);
    await expect(h.db.query('DELETE FROM claims WHERE id=$1', [f.proposal])).rejects.toThrow(/cannot be deleted/);
    await h.db.query('DELETE FROM claims WHERE id=$1', [f.draft]); // personal draft: allowed
  });
});

describe('account deletion', () => {
  it('blocked for a sole clan administrator; requires password and typed confirmation', async () => {
    const f = await family('acc1');
    const pv = (await get(f.admin.token, '/account/deletion')).json.preview;
    expect(pv.blockers).toEqual([expect.objectContaining({ code: 'SOLE_CLAN_ADMIN', clanId: f.clan })]);
    expect((await post(f.admin.token, '/account/deletion', { password: PW, confirm: 'DELETE' })).json.error).toBe('deletion_blocked');
    expect((await post(f.member.token, '/account/deletion', { password: PW, confirm: 'yes' })).status).toBe(400);
    expect((await post(f.member.token, '/account/deletion', { password: 'nope', confirm: 'DELETE' })).json.error).toBe('invalid_password');
  });

  it('cooling-off, then anonymises the account and keeps family history', async () => {
    const f = await family('acc2');
    const r = await post(f.member.token, '/account/deletion', { password: PW, confirm: 'DELETE' });
    expect(r.status).toBe(202);
    expect((await post(f.member.token, '/account/deletion', { password: PW, confirm: 'DELETE' })).json.error).toBe('deletion_already_requested');
    expect(await processDeletionRequests(h.db, new Date())).toEqual([]); // cooling-off not over
    const later = new Date(Date.now() + 8 * 86400_000);
    const dry = await processDeletionRequests(h.db, later, true);
    expect(dry.find(d => d.requestId === r.json.id)!.outcome).toBe('WOULD_COMPLETE');
    expect((await get(f.member.token, '/me')).status).toBe(200); // dry run changed nothing
    const done = await processDeletionRequests(h.db, later);
    expect(done.find(d => d.requestId === r.json.id)!.outcome).toBe('COMPLETED');

    expect((await get(f.member.token, '/me')).status).toBe(401);
    expect((await post(null, '/auth/login', { email: f.member.email, password: PW, session: 'bearer' })).status).toBe(401);
    const acct = (await h.db.query<any>('SELECT email, display_name, password_hash FROM accounts WHERE id=$1', [f.member.id])).rows[0];
    expect(acct.email).toMatch(/^deleted\+.*@deleted\.invalid$/);
    expect(acct.display_name).toBe('Tài khoản đã xoá');
    // family history kept: shared person, official claim (now anonymous author); proposal withdrawn
    expect((await get(f.admin.token, `/clans/${f.clan}/persons/${f.shared}`)).status).toBe(200);
    const claims = (await get(f.admin.token, `/clans/${f.clan}/persons/${f.shared}/claims`)).json;
    expect(claims.map((c: any) => c.id)).toContain(f.official);
    expect(claims.map((c: any) => c.id)).not.toContain(f.proposal);
    expect((await get(f.admin.token, `/clans/${f.clan}/review-queue`)).json).toEqual([]);
    const grants = (await get(f.admin.token, `/clans/${f.clan}/grants`)).json.filter((g: any) => g.subjectId === f.member.id);
    expect(grants.every((g: any) => g.revokedAt)).toBe(true);
    // the email can be registered again by a new person
    expect((await post(null, '/auth/register', { email: f.member.email, password: PW, displayName: 'Mới', session: 'bearer' })).status).toBe(201);
  });

  it('a request can be cancelled; legal hold blocks execution', async () => {
    const f = await family('acc3');
    await post(f.member.token, '/account/deletion', { password: PW, confirm: 'DELETE' });
    expect((await post(f.member.token, '/account/deletion/cancel')).status).toBe(204);
    const r = await post(f.member.token, '/account/deletion', { password: PW, confirm: 'DELETE' });
    await h.db.query("UPDATE accounts SET legal_hold_at=now(), legal_hold_reason='court order' WHERE id=$1", [f.member.id]);
    const out = await processDeletionRequests(h.db, new Date(Date.now() + 8 * 86400_000));
    expect(out.find(d => d.requestId === r.json.id)!.outcome).toBe('BLOCKED');
    expect((await get(f.member.token, '/me')).status).toBe(200);
  });
});
