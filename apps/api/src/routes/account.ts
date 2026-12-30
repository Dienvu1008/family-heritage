import type { FastifyInstance } from 'fastify';
import { AccountDeletionBody, WorkspaceDeleteBody } from '@fh/contracts';
import { HttpError, type Kit } from '../kit.js';
import { accountPreview, deleteWorkspace, workspacePreview } from '../lifecycle.js';

/**
 * Account deletion (with cooling-off period, executed by the `deletions` job) and immediate deletion of
 * one's personal workspace in a clan. Both require the password and, for MFA accounts, a recent second factor.
 */
export async function registerAccount(app: FastifyInstance, kit: Kit) {
  const { db } = kit;

  app.get('/account/deletion', async (req) => {
    const a = await kit.authenticate(req);
    const r = await db.query<any>("SELECT * FROM deletion_requests WHERE account_id=$1 ORDER BY requested_at DESC LIMIT 1", [a.id]);
    const d = r.rows[0];
    return {
      request: d ? { id: d.id, status: d.status, requestedAt: d.requested_at, executeAfter: d.execute_after, blockedReason: d.blocked_reason } : null,
      preview: await accountPreview(db, a.id),
    };
  });

  app.post('/account/deletion', async (req, reply) => {
    const a = await kit.authenticate(req);
    const b = AccountDeletionBody.parse(req.body);
    await kit.checkPassword(a.id, b.password);
    await kit.requireStepUp(a);
    const out = await db.tx(async q => {
      const preview = await accountPreview(q, a.id);
      if (preview.blockers.length) throw Object.assign(new HttpError(409, 'deletion_blocked', 'Resolve the listed blockers first'), { details: preview.blockers });
      const executeAfter = new Date(kit.now().getTime() + kit.deletionCoolingDays * 86400_000);
      try {
        const r = await q.query<any>('INSERT INTO deletion_requests (account_id, execute_after, preview, requested_at) VALUES ($1,$2,$3,$4) RETURNING id',
          [a.id, executeAfter, JSON.stringify(preview), kit.now()]);
        await kit.audit(q, null, a.id, 'account.deletion_request', 'account', a.id, null, { requestId: r.rows[0].id, executeAfter });
        return { id: r.rows[0].id, status: 'PENDING', executeAfter, preview };
      } catch (e: any) { if (e?.code === '23505') throw new HttpError(409, 'deletion_already_requested'); throw e; }
    });
    await kit.mailer.send(a.email, 'Yêu cầu xoá tài khoản Family Heritage',
      `Tài khoản của bạn sẽ bị xoá sau ${out.executeAfter.toISOString().slice(0, 10)}. Nếu bạn không yêu cầu, hãy đăng nhập và huỷ ngay, rồi đổi mật khẩu.`);
    return reply.status(202).send(out);
  });

  app.post('/account/deletion/cancel', async (req, reply) => {
    const a = await kit.authenticate(req);
    const r = await db.query<any>("UPDATE deletion_requests SET status='CANCELLED' WHERE account_id=$1 AND status='PENDING' RETURNING id", [a.id]);
    if (!r.rows[0]) throw new HttpError(404, 'not_found');
    await kit.audit(db, null, a.id, 'account.deletion_cancel', 'account', a.id, null, { requestId: r.rows[0].id });
    return reply.status(204).send();
  });

  /** Personal workspace in one clan: dry-run by default; real deletion needs dryRun=false and the password. */
  app.post('/clans/:clanId/workspace/delete', async (req) => {
    const c = await kit.clanRequest(req);
    const b = WorkspaceDeleteBody.parse(req.body);
    if (b.dryRun) return { dryRun: true, ...(await workspacePreview(db, c.acct.id, c.clanId)) };
    await kit.checkPassword(c.acct.id, b.password ?? '');
    await kit.requireStepUp(c.acct);
    return db.tx(async q => {
      const preview = await workspacePreview(q, c.acct.id, c.clanId);
      await deleteWorkspace(q, c.acct.id, c.clanId, kit.now());
      // The shared audit trail records that it happened, never what was deleted.
      await kit.audit(q, c.clanId, c.acct.id, 'workspace.delete', 'account', c.acct.id, null, null);
      return { dryRun: false, ...preview };
    });
  });
}
