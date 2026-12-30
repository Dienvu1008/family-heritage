/**
 * Scheduled jobs. Run from cron / a scheduler, e.g. daily at 06:00 Asia/Ho_Chi_Minh:
 *   node apps/api/dist/jobs.js reminders
 *   node apps/api/dist/jobs.js migrate
 */
import { start } from './config.js';
import { runMemorialReminders } from './routes/memorials.js';
import type { Kit } from './kit.js';

const job = process.argv[2];
const { app, db } = await start();
try {
  if (job === 'reminders') {
    const n = await runMemorialReminders((app as any).fhKit as Kit);
    console.log(`Queued ${n} memorial reminder(s).`);
  } else if (job === 'migrate') {
    console.log('Migrations are up to date.');
  } else {
    console.error('Usage: jobs.js <reminders|migrate>');
    process.exitCode = 2;
  }
} finally {
  await app.close();
  await db.close();
}
