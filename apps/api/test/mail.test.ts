import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import nodemailer from 'nodemailer';
import { harness, type Harness } from './harness.js';
import { deliverOutbox, MAX_ATTEMPTS } from '../src/mail.js';

let h: Harness;
beforeAll(async () => { h = await harness(); });
afterAll(async () => { await h?.close(); });

describe('outbox delivery worker', () => {
  it('delivers queued mail once through a real nodemailer transport (JSON transport, no network)', async () => {
    // The database may be shared with other suites (PostgreSQL in CI): drain earlier mail first.
    while ((await deliverOutbox(h.db, { sendMail: async () => undefined }, 'x@example.test')).sent > 0) { /* drain */ }
    const u = await h.user('mail1');
    await h.call(null, 'POST', '/auth/password-reset/request', { email: u.email });
    const sent: any[] = [];
    const json = nodemailer.createTransport({ jsonTransport: true });
    const transport = { sendMail: async (m: any) => { const info: any = await json.sendMail(m); sent.push(JSON.parse(info.message)); return info; } };
    const r = await deliverOutbox(h.db, transport, 'Gia Phả <no-reply@example.test>');
    expect(r.sent).toBeGreaterThanOrEqual(1);
    const mine = sent.find(m => m.to[0].address === u.email && m.subject.startsWith('Đặt lại'));
    expect(mine.subject).toContain('Đặt lại mật khẩu');
    expect(mine.text).toContain('#/reset/');
    expect((await deliverOutbox(h.db, transport, 'x@example.test')).sent).toBe(0); // nothing left to send
  });

  it('retries failures with backoff and stops after MAX_ATTEMPTS', async () => {
    await h.db.query("INSERT INTO outbox (channel, recipient, subject, body) VALUES ('EMAIL','fail@example.test','s','b')");
    const failing = { sendMail: async () => { throw new Error('smtp down'); } };
    const t0 = new Date();
    expect((await deliverOutbox(h.db, failing, 'x@example.test', t0)).failed).toBe(1);
    expect((await deliverOutbox(h.db, failing, 'x@example.test', t0)).failed).toBe(0); // backoff: not retried immediately
    for (let i = 1; i < MAX_ATTEMPTS + 2; i++) await deliverOutbox(h.db, failing, 'x@example.test', new Date(t0.getTime() + 2 ** (i + 1) * 60_000));
    const row = await h.db.query<any>("SELECT attempts, sent_at FROM outbox WHERE recipient='fail@example.test'");
    expect(row.rows[0].attempts).toBe(MAX_ATTEMPTS);
    expect(row.rows[0].sent_at).toBeNull();
  });
});
