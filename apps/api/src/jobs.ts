/**
 * Scheduled jobs. Run from cron / a scheduler:
 *   node apps/api/dist/jobs.js reminders   # daily, e.g. 06:00 Asia/Ho_Chi_Minh
 *   node apps/api/dist/jobs.js mail        # every minute; needs SMTP_URL and MAIL_FROM
 *   node apps/api/dist/jobs.js migrate
 */
import { start } from './config.js';
import { runMemorialReminders } from './routes/memorials.js';
import { deliverOutbox, smtpTransport } from './mail.js';
import type { Kit } from './kit.js';

const job = process.argv[2];
const { app, db } = await start();
try {
  if (job === 'reminders') {
    const n = await runMemorialReminders((app as any).fhKit as Kit);
    console.log(`Queued ${n} memorial reminder(s).`);
  } else if (job === 'mail') {
    const url = process.env.SMTP_URL, from = process.env.MAIL_FROM;
    if (!url || !from) throw new Error('SMTP_URL and MAIL_FROM are required for mail delivery');
    const r = await deliverOutbox(db, await smtpTransport(url), from);
    console.log(`Mail: ${r.sent} sent, ${r.failed} failed (will retry).`);
  } else if (job === 'mfa-reset') {
    // Operator recovery after out-of-band identity verification: removes MFA and signs the account out everywhere.
    const email = (process.argv[3] ?? '').trim().toLowerCase();
    const operator = process.env.OPERATOR_NAME;
    if (!email || !operator) throw new Error('Usage: OPERATOR_NAME=<who> jobs.js mfa-reset <email>');
    await db.tx(async q => {
      const a = await q.query<any>('SELECT id FROM accounts WHERE email=$1', [email]);
      if (!a.rows[0]) throw new Error('account not found');
      const id = a.rows[0].id;
      await q.query('UPDATE accounts SET mfa_secret_enc=NULL, mfa_pending_secret_enc=NULL, mfa_enabled_at=NULL, mfa_last_step=NULL, mfa_failures=0, mfa_locked_until=NULL WHERE id=$1', [id]);
      await q.query('DELETE FROM mfa_recovery_codes WHERE account_id=$1', [id]);
      await q.query('UPDATE sessions SET revoked_at=now() WHERE account_id=$1 AND revoked_at IS NULL', [id]);
      await q.query("INSERT INTO audit_log (clan_id, actor_id, action, target_type, target_id, reason) VALUES (NULL, NULL, 'account.mfa_reset_by_operator', 'account', $1, $2)", [id, `operator: ${operator}`]);
    });
    console.log(`MFA removed and sessions revoked for ${email}.`);
  } else if (job === 'migrate') {
    console.log('Migrations are up to date.');
  } else {
    console.error('Usage: jobs.js <reminders|mail|migrate>');
    process.exitCode = 2;
  }
} finally {
  await app.close();
  await db.close();
}
