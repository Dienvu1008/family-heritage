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
