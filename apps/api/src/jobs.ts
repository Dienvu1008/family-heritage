/**
 * Scheduled jobs. Run from cron / a scheduler:
 *   node apps/api/dist/jobs.js reminders   # daily, e.g. 06:00 Asia/Ho_Chi_Minh
 *   node apps/api/dist/jobs.js mail        # every minute; needs SMTP_URL and MAIL_FROM
 *   node apps/api/dist/jobs.js migrate
 */
import { configSummary, openDb, readConfig, start } from './config.js';
import { runMemorialReminders } from './routes/memorials.js';
import { deliverOutbox, smtpTransport } from './mail.js';
import { processDeletionRequests, purgeDeletedMedia, verifyMedia } from './lifecycle.js';
import { LocalStorage } from './storage.js';
import { s3Storage } from './storage-s3.js';
import type { Kit } from './kit.js';

const job = process.argv[2];

if (job === 'check-config') {
  // Validates the environment and probes the database and storage WITHOUT applying migrations.
  // Prints no secrets. Exit code 1 if anything is wrong.
  let ok = true;
  const report = (name: string, good: boolean, detail: string) => { console.log(`${good ? 'OK  ' : 'FAIL'} ${name}: ${detail}`); if (!good) ok = false; };
  let cfg: ReturnType<typeof readConfig> | undefined;
  try { cfg = readConfig(); report('environment', true, JSON.stringify(configSummary(cfg))); } catch (e) { report('environment', false, (e as Error).message); }
  if (cfg) {
    try {
      const db = await openDb(cfg);
      try { await db.query('SELECT 1'); report('database', true, cfg.databaseUrl ? 'PostgreSQL reachable' : 'embedded PGlite (development only)'); }
      finally { await db.close(); }
    } catch (e) { report('database', false, (e as Error).message); }
    try {
      const storage = cfg.storage === 's3' ? await s3Storage(cfg.s3!) : new LocalStorage(cfg.uploadDir);
      await storage.health();
      report('storage', true, cfg.storage === 's3' ? `S3 bucket ${cfg.s3!.bucket} reachable` : `local directory ${cfg.uploadDir} writable`);
    } catch (e) { report('storage', false, (e as Error).message); }
    report('mail', true, process.env.SMTP_URL && process.env.MAIL_FROM ? 'SMTP_URL and MAIL_FROM set' : 'not configured: emails stay queued in outbox (warning)');
  }
  process.exit(ok ? 0 : 1);
}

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
  } else if (job === 'deletions') {
    // Daily. --dry-run prints what would be deleted without changing anything.
    const dry = process.argv.includes('--dry-run');
    const r = await processDeletionRequests(db, new Date(), dry);
    console.log(JSON.stringify({ dryRun: dry, results: r.map(x => ({ requestId: x.requestId, outcome: x.outcome, blockers: x.preview.blockers })) }, null, 2));
  } else if (job === 'purge-media') {
    // Daily. Deletes stored objects of media soft-deleted more than MEDIA_RETENTION_DAYS ago.
    const kit = (app as any).fhKit as Kit;
    const before = new Date(Date.now() - kit.mediaRetentionDays * 86400_000);
    console.log(JSON.stringify(await purgeDeletedMedia(db, kit.storage, before, new Date())));
  } else if (job === 'verify-media') {
    // After a restore (and periodically): every media object present with the recorded checksum.
    const r = await verifyMedia(db, ((app as any).fhKit as Kit).storage);
    console.log(JSON.stringify(r));
    if (r.missing.length || r.corrupt.length) process.exitCode = 1;
  } else if (job === 'legal-hold') {
    // OPERATOR_NAME=<who> jobs.js legal-hold <email> on|off "<reason>"
    const [email, state, reason] = [process.argv[3]?.toLowerCase(), process.argv[4], process.argv[5]];
    const operator = process.env.OPERATOR_NAME;
    if (!email || !['on', 'off'].includes(state ?? '') || !operator || (state === 'on' && !reason)) throw new Error('Usage: OPERATOR_NAME=<who> jobs.js legal-hold <email> on|off "<reason>"');
    const r = await db.query<any>('UPDATE accounts SET legal_hold_at=$2, legal_hold_reason=$3 WHERE email=$1 RETURNING id',
      [email, state === 'on' ? new Date() : null, state === 'on' ? reason : null]);
    if (!r.rows[0]) throw new Error('account not found');
    await db.query("INSERT INTO audit_log (actor_id, action, target_type, target_id, reason) VALUES (NULL, $1, 'account', $2, $3)",
      [`account.legal_hold_${state}`, r.rows[0].id, `operator: ${operator}; ${reason ?? ''}`]);
    console.log(`Legal hold ${state} for ${email}.`);
  } else if (job === 'migrate') {
    console.log('Migrations are up to date.');
  } else {
    console.error('Usage: jobs.js <check-config|reminders|mail|deletions|purge-media|verify-media|legal-hold|mfa-reset|migrate>');
    process.exitCode = 2;
  }
} finally {
  await app.close();
  await db.close();
}
