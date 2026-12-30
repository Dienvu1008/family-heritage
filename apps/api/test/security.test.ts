// Phase 2 security suite: sessions per device, TOTP MFA, step-up, clan MFA policy, shared rate limits.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as OTPAuth from 'otpauth';
import { buildApp } from '../src/app.js';
import { totpCode } from '../src/mfa.js';
import { harness, type Harness } from './harness.js';

let h: Harness;
beforeAll(async () => { h = await harness(); });
afterAll(async () => { await h?.close(); });

/** A second app instance on the same database with a controllable clock. */
async function clockApp(start = Date.now()) {
  let t = start;
  const app = await buildApp({ db: h.db, now: () => new Date(t), authRateLimit: { max: 100000, timeWindow: '1 minute' } });
  const call = async (token: string | null, method: string, url: string, payload?: unknown) => {
    const r = await app.inject({ method: method as any, url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
    return { status: r.statusCode, json: r.body ? JSON.parse(r.body) : null };
  };
  return { app, call, advance: (ms: number) => { t += ms; }, at: () => new Date(t) };
}

describe('session modes and devices', () => {
  it('cookie logins never expose the token; bearer logins never set a cookie; each is accepted only in its own channel', async () => {
    const u = await h.user('sess1');
    const cookieLogin = await h.app.inject({ method: 'POST', url: '/auth/login', payload: { email: u.email, password: 'correct horse battery' } });
    expect(JSON.parse(cookieLogin.body)).not.toHaveProperty('token');
    const cookie = String(cookieLogin.headers['set-cookie']).split(';')[0]!;
    const cookieToken = cookie.split('=')[1]!;
    // a cookie session token presented as a bearer token is rejected
    expect((await h.call(cookieToken, 'GET', '/me')).status).toBe(401);
    const bearer = await h.app.inject({ method: 'POST', url: '/auth/login', payload: { email: u.email, password: 'correct horse battery', session: 'bearer' } });
    expect(bearer.headers['set-cookie']).toBeUndefined();
    const token = JSON.parse(bearer.body).token;
    // a bearer token presented as a cookie is rejected
    expect((await h.app.inject({ method: 'GET', url: '/me', headers: { cookie: `fh_session=${token}` } })).statusCode).toBe(401);
    expect((await h.call(token, 'GET', '/me')).status).toBe(200);
  });

  it('lists devices and revokes one (lost phone) without affecting others; other accounts cannot revoke', async () => {
    const u = await h.user('sess2');
    const phone = (await h.app.inject({ method: 'POST', url: '/auth/login', headers: { 'x-fh-client': 'android/1.0.0' }, payload: { email: u.email, password: 'correct horse battery', session: 'bearer' } })).json().token;
    const list = (await h.call(u.token, 'GET', '/auth/sessions')).json;
    expect(list.length).toBeGreaterThanOrEqual(2);
    expect(list.filter((s: any) => s.current)).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain(phone); // tokens are never listed
    const phoneSession = list.find((s: any) => s.clientLabel === 'android/1.0.0');
    const other = await h.user('sess2_other');
    expect((await h.call(other.token, 'POST', `/auth/sessions/${phoneSession.id}/revoke`)).status).toBe(404);
    expect((await h.call(u.token, 'POST', `/auth/sessions/${phoneSession.id}/revoke`)).status).toBe(204);
    expect((await h.call(phone, 'GET', '/me')).status).toBe(401);
    expect((await h.call(u.token, 'GET', '/me')).status).toBe(200);
  });

  it('sessions expire after 14 days without use', async () => {
    const c = await clockApp();
    const u = await h.user('sess3');
    const tok = (await c.call(null, 'POST', '/auth/login', { email: u.email, password: 'correct horse battery', session: 'bearer' })).json.token;
    c.advance(13 * 86400_000);
    expect((await c.call(tok, 'GET', '/me')).status).toBe(200); // use refreshes the idle timer
    c.advance(13 * 86400_000);
    expect((await c.call(tok, 'GET', '/me')).status).toBe(200);
    c.advance(15 * 86400_000);
    expect((await c.call(tok, 'GET', '/me')).status).toBe(401);
    await c.app.close();
  });
});

describe('TOTP two-factor authentication', () => {
  async function enrol(c: Awaited<ReturnType<typeof clockApp>>, name: string) {
    const u = await h.user(name);
    const token = (await c.call(null, 'POST', '/auth/login', { email: u.email, password: 'correct horse battery', session: 'bearer' })).json.token;
    expect((await c.call(token, 'POST', '/auth/mfa/setup', { password: 'wrong password' })).json.error).toBe('invalid_password');
    const setup = (await c.call(token, 'POST', '/auth/mfa/setup', { password: 'correct horse battery' })).json;
    expect(setup.otpauthUri).toMatch(/^otpauth:\/\/totp\//);
    expect((await c.call(token, 'POST', '/auth/mfa/activate', { code: '000000' })).json.error).toBe('invalid_mfa_code');
    const act = await c.call(token, 'POST', '/auth/mfa/activate', { code: totpCode(setup.secret, c.at()) });
    expect(act.status).toBe(200);
    expect(act.json.recoveryCodes).toHaveLength(10);
    return { u, token, secret: setup.secret as string, recovery: act.json.recoveryCodes as string[] };
  }

  it('secret is encrypted at rest; login needs the second factor; codes cannot be replayed; recovery codes are single use', async () => {
    const c = await clockApp();
    const m = await enrol(c, 'mfa1');
    const row = (await h.db.query<any>('SELECT mfa_secret_enc FROM accounts WHERE id=$1', [m.u.id])).rows[0];
    expect(row.mfa_secret_enc).not.toContain(m.secret);
    expect((await c.call(m.token, 'GET', '/me')).json.mfaEnabled).toBe(true);
    // activation signed out other devices
    expect((await c.call(m.u.token, 'GET', '/me')).status).toBe(401);
    const step1 = await c.call(null, 'POST', '/auth/login', { email: m.u.email, password: 'correct horse battery', session: 'bearer' });
    expect(step1.json).toMatchObject({ mfaRequired: true });
    expect(step1.json.token).toBeUndefined();
    // the code used for activation is already consumed (same time step)
    expect((await c.call(null, 'POST', '/auth/login/mfa', { challenge: step1.json.challenge, code: totpCode(m.secret, c.at()) })).json.error).toBe('invalid_mfa_code');
    c.advance(30_000);
    const ok = await c.call(null, 'POST', '/auth/login/mfa', { challenge: step1.json.challenge, code: totpCode(m.secret, c.at()) });
    expect(ok.status).toBe(200);
    expect((await c.call(ok.json.token, 'GET', '/me')).status).toBe(200);
    // challenge cannot be reused
    c.advance(30_000);
    expect((await c.call(null, 'POST', '/auth/login/mfa', { challenge: step1.json.challenge, code: totpCode(m.secret, c.at()) })).json.error).toBe('mfa_challenge_invalid');
    // recovery code works once
    const ch2 = (await c.call(null, 'POST', '/auth/login', { email: m.u.email, password: 'correct horse battery', session: 'bearer' })).json.challenge;
    expect((await c.call(null, 'POST', '/auth/login/mfa', { challenge: ch2, code: m.recovery[0] })).status).toBe(200);
    const ch3 = (await c.call(null, 'POST', '/auth/login', { email: m.u.email, password: 'correct horse battery', session: 'bearer' })).json.challenge;
    expect((await c.call(null, 'POST', '/auth/login/mfa', { challenge: ch3, code: m.recovery[0] })).json.error).toBe('invalid_mfa_code');
    await c.app.close();
  });

  it('brute force: a challenge allows 5 attempts and 10 failures lock verification', async () => {
    const c = await clockApp();
    const m = await enrol(c, 'mfa2');
    const ch = (await c.call(null, 'POST', '/auth/login', { email: m.u.email, password: 'correct horse battery', session: 'bearer' })).json.challenge;
    for (let i = 0; i < 5; i++) await c.call(null, 'POST', '/auth/login/mfa', { challenge: ch, code: '111111' });
    c.advance(30_000);
    expect((await c.call(null, 'POST', '/auth/login/mfa', { challenge: ch, code: totpCode(m.secret, c.at()) })).json.error).toBe('mfa_challenge_invalid');
    const ch2 = (await c.call(null, 'POST', '/auth/login', { email: m.u.email, password: 'correct horse battery', session: 'bearer' })).json.challenge;
    for (let i = 0; i < 5; i++) await c.call(null, 'POST', '/auth/login/mfa', { challenge: ch2, code: '222222' });
    const ch3 = (await c.call(null, 'POST', '/auth/login', { email: m.u.email, password: 'correct horse battery', session: 'bearer' })).json.challenge;
    c.advance(30_000);
    // now locked: even the right code is refused for 15 minutes
    expect((await c.call(null, 'POST', '/auth/login/mfa', { challenge: ch3, code: totpCode(m.secret, c.at()) })).status).toBe(401);
    c.advance(16 * 60_000);
    const ch4 = (await c.call(null, 'POST', '/auth/login', { email: m.u.email, password: 'correct horse battery', session: 'bearer' })).json.challenge;
    expect((await c.call(null, 'POST', '/auth/login/mfa', { challenge: ch4, code: totpCode(m.secret, c.at()) })).status).toBe(200);
    await c.app.close();
  });

  it('step-up: governance actions need a recent second factor; clan policy requires MFA for administrators', async () => {
    const c = await clockApp();
    const m = await enrol(c, 'mfa3');
    const clan = (await c.call(m.token, 'POST', '/clans', { name: 'Họ MFA' })).json.id;
    const viewer = await h.user('mfa3_v');
    // within 15 minutes of activation: allowed
    expect((await c.call(m.token, 'POST', `/clans/${clan}/grants`, { subjectEmail: viewer.email, role: 'VIEWER' })).status).toBe(201);
    c.advance(20 * 60_000);
    expect((await c.call(m.token, 'POST', `/clans/${clan}/invitations`, { role: 'VIEWER' })).json.error).toBe('mfa_step_up_required');
    expect((await c.call(m.token, 'POST', '/auth/mfa/verify', { code: totpCode(m.secret, c.at()) })).status).toBe(204);
    expect((await c.call(m.token, 'POST', `/clans/${clan}/invitations`, { role: 'VIEWER' })).status).toBe(201);
    // policy: require MFA for administrators
    expect((await c.call(m.token, 'PATCH', `/clans/${clan}/settings`, { requireAdminMfa: true })).json.requireAdminMfa).toBe(true);
    const admin2 = await h.user('mfa3_admin2');
    expect((await c.call(m.token, 'POST', `/clans/${clan}/grants`, { subjectEmail: admin2.email, role: 'CLAN_ADMIN' })).status).toBe(201);
    const tok2 = (await c.call(null, 'POST', '/auth/login', { email: admin2.email, password: 'correct horse battery', session: 'bearer' })).json.token;
    expect((await c.call(tok2, 'POST', `/clans/${clan}/invitations`, { role: 'VIEWER' })).json.error).toBe('mfa_required_by_clan');
    // reading still works without MFA
    expect((await c.call(tok2, 'GET', `/clans/${clan}/persons`)).status).toBe(200);
    // the policy holder cannot disable MFA while it applies
    c.advance(30_000);
    expect((await c.call(m.token, 'POST', '/auth/mfa/disable', { password: 'correct horse battery', code: totpCode(m.secret, c.at()) })).json.error).toBe('mfa_required_by_clan');
    // an admin without MFA cannot turn the policy on
    const c2 = (await c.call(tok2, 'POST', '/clans', { name: 'Không MFA' })).json.id;
    expect((await c.call(tok2, 'PATCH', `/clans/${c2}/settings`, { requireAdminMfa: true })).json.error).toBe('mfa_needed_to_require');
    const audit = (await c.call(m.token, 'GET', `/clans/${clan}/audit`)).json.map((a: any) => a.action);
    expect(audit).toContain('clan.settings');
    await c.app.close();
  });
});

describe('shared rate limiting across instances', () => {
  it('two API instances on one database share the same counters', async () => {
    const mk = () => buildApp({ db: h.db, authRateLimit: { max: 3, timeWindow: '1 minute' } });
    const [a, b] = await Promise.all([mk(), mk()]);
    const login = (app: typeof a) => app.inject({ method: 'POST', url: '/auth/login', remoteAddress: '203.0.113.7', payload: { email: 'nobody@example.test', password: 'x' } });
    const codes = [];
    for (const app of [a, b, a, b, a]) codes.push((await login(app)).statusCode);
    expect(codes).toEqual([401, 401, 401, 429, 429]);
    // a different client address is unaffected
    expect((await a.inject({ method: 'POST', url: '/auth/login', remoteAddress: '203.0.113.8', payload: { email: 'nobody@example.test', password: 'x' } })).statusCode).toBe(401);
    await a.close(); await b.close();
  });

  it('concurrent requests are counted atomically', async () => {
    const app = await buildApp({ db: h.db, authRateLimit: { max: 5, timeWindow: '1 minute' } });
    const res = await Promise.all(Array.from({ length: 12 }, () =>
      app.inject({ method: 'POST', url: '/auth/password-reset/request', remoteAddress: '198.51.100.9', payload: { email: 'nobody@example.test' } })));
    expect(res.filter(r => r.statusCode === 202)).toHaveLength(5);
    expect(res.filter(r => r.statusCode === 429)).toHaveLength(7);
    await app.close();
  });
});

describe('client compatibility', () => {
  it('/meta advertises versions and capabilities; clients older than the minimum get 426', async () => {
    const m = (await h.call(null, 'GET', '/meta')).json;
    expect(m).toMatchObject({ apiVersion: '1', minClientApiVersion: '1', authModes: ['cookie', 'bearer'] });
    expect(m.capabilities).toContain('mfa.totp');
    const old = await h.app.inject({ method: 'GET', url: '/me', headers: { 'x-fh-api-version': '0' } });
    expect(old.statusCode).toBe(426);
    expect(JSON.parse(old.body).error).toBe('client_upgrade_required');
    expect((await h.app.inject({ method: 'GET', url: '/meta', headers: { 'x-fh-api-version': '1' } })).statusCode).toBe(200);
    void OTPAuth;
  });
});
