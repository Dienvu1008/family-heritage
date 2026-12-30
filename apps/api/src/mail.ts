import type { Db } from './db.js';

/** Minimal transport contract (nodemailer's Transporter satisfies it). */
export interface MailTransport { sendMail(msg: { from: string; to: string; subject: string; text: string }): Promise<unknown> }

export const MAX_ATTEMPTS = 8;

/**
 * Outbox delivery worker. Rows are claimed with FOR UPDATE SKIP LOCKED so several workers can run.
 * Failed rows are retried with exponential backoff (2^attempts minutes) up to MAX_ATTEMPTS.
 * Message bodies may contain invitation/reset links: they are never logged.
 */
export async function deliverOutbox(db: Db, transport: MailTransport, from: string, now = new Date(), batch = 50): Promise<{ sent: number; failed: number }> {
  let sent = 0, failed = 0;
  for (;;) {
    const done = await db.tx(async q => {
      const r = await q.query<any>(
        `SELECT * FROM outbox WHERE sent_at IS NULL AND attempts < $1
           AND (attempts = 0 OR created_at + (interval '1 minute' * power(2, attempts)) <= $2)
         ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`, [MAX_ATTEMPTS, now]);
      const m = r.rows[0];
      if (!m) return true;
      try {
        await transport.sendMail({ from, to: m.recipient, subject: m.subject, text: m.body });
        // Bodies can contain bearer links (invitation, reset, verification): blank them once delivered.
        await q.query("UPDATE outbox SET sent_at=$2, attempts=attempts+1, body='' WHERE id=$1", [m.id, now]);
        sent++;
      } catch {
        // After the last attempt the body is blanked too; the link would be unusable to anyone anyway.
        await q.query("UPDATE outbox SET attempts=attempts+1, body=CASE WHEN attempts+1 >= $2 THEN '' ELSE body END WHERE id=$1", [m.id, MAX_ATTEMPTS]);
        failed++;
      }
      return false;
    });
    if (done || sent + failed >= batch) break;
  }
  return { sent, failed };
}

/** SMTP transport from SMTP_URL (e.g. smtps://user:pass@smtp.example.com:465). */
export async function smtpTransport(url: string): Promise<MailTransport> {
  const { default: nodemailer } = await import('nodemailer');
  return nodemailer.createTransport(url);
}
