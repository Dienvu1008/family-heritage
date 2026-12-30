import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authorizeDelegation, authorizeWith, ROLES, ROLE_PERMISSIONS, scopeContains, type Role } from '@fh/core';
import { HttpError, SHARED_STATES, type Kit } from '../kit.js';
import { hashToken, newToken } from '../security.js';

/**
 * Invitation lifecycle: PENDING -> ACCEPTED | DECLINED | REVOKED | (EXPIRED by time).
 * The token is a bearer secret (shown once, stored hashed). It only proves possession of the link:
 * the recipient must still authenticate, the email restriction (if any) must match, and the inviter's
 * authority is re-checked at acceptance time. A QR code just encodes the same link.
 */
export async function registerInvitations(app: FastifyInstance, kit: Kit) {
  const { db } = kit;
  const uuid = z.uuid();
  const publicLimit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

  const status = (r: any, now: Date) =>
    r.accepted_at ? 'ACCEPTED' : r.revoked_at ? 'REVOKED' : r.declined_at ? 'DECLINED' : new Date(r.expires_at) <= now ? 'EXPIRED' : 'PENDING';
  const dto = (r: any, now: Date) => ({
    id: r.id, role: r.role, branchId: r.branch_id, email: r.email, personId: r.person_id, message: r.message,
    createdBy: r.created_by, createdAt: r.created_at, expiresAt: r.expires_at, status: status(r, now), acceptedBy: r.accepted_by,
  });

  app.post('/clans/:clanId/invitations', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const b = z.object({
      role: z.enum(ROLES).default('VIEWER'), branchId: uuid.nullable().default(null),
      email: z.email().transform(s => s.trim().toLowerCase()).nullish(), personId: uuid.nullish(),
      message: z.string().max(1000).default(''), expiresInDays: z.number().int().min(1).max(30).default(14),
    }).parse(req.body);
    c.checkBranch(b.branchId);
    c.require('invite.create', b.branchId);
    const d = authorizeDelegation(c.ctx.grants, c.ctx.tree, c.acct.id, b.role, c.scope(b.branchId), kit.now());
    if (!d.allowed) throw new HttpError(403, 'forbidden', `Delegation denied: ${d.reason}`);
    if (b.personId) {
      const p = await kit.visiblePerson(c, b.personId);
      if (!SHARED_STATES.includes(p.state)) throw new HttpError(422, 'person_is_private');
    }
    const token = newToken();
    const expires = new Date(kit.now().getTime() + b.expiresInDays * 86400_000);
    const out = await db.tx(async q => {
      const r = await q.query<any>(
        `INSERT INTO invitations (clan_id, token_hash, role, branch_id, email, person_id, message, created_by, created_at, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [c.clanId, hashToken(token), b.role, b.branchId, b.email ?? null, b.personId ?? null, b.message, c.acct.id, kit.now(), expires]);
      await kit.audit(q, c.clanId, c.acct.id, 'invitation.create', 'invitation', r.rows[0].id, null,
        { role: b.role, branchId: b.branchId, email: b.email ?? null, expiresAt: expires });
      return r.rows[0];
    });
    // Fragment (#) keeps the token out of server logs and Referer headers.
    const url = `${kit.publicUrl}/#/invite/${token}`;
    if (b.email) {
      const clan = await db.query<any>('SELECT name FROM clans WHERE id=$1', [c.clanId]);
      await kit.mailer.send(b.email, `Lời mời tham gia ${clan.rows[0].name}`,
        `${c.acct.displayName} mời bạn tham gia gia phả "${clan.rows[0].name}".\n\nMở liên kết để chấp nhận (hết hạn ${expires.toISOString().slice(0, 10)}):\n${url}\n\n${b.message}`);
    }
    return reply.status(201).send({ ...dto(out, kit.now()), token, url });
  });

  app.get('/clans/:clanId/invitations', async (req) => {
    const c = await kit.clanRequest(req);
    const r = await db.query<any>('SELECT * FROM invitations WHERE clan_id=$1 ORDER BY created_at DESC LIMIT 500', [c.clanId]);
    return r.rows.filter(x => x.created_by === c.acct.id || c.can('invite.create', x.branch_id)).map(x => dto(x, kit.now()));
  });

  app.post('/clans/:clanId/invitations/:id/revoke', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const id = uuid.safeParse((req.params as any).id);
    if (!id.success) throw new HttpError(404, 'not_found');
    await db.tx(async q => {
      const r = await q.query<any>('SELECT * FROM invitations WHERE id=$1 AND clan_id=$2 FOR UPDATE', [id.data, c.clanId]);
      const inv = r.rows[0];
      if (!inv) throw new HttpError(404, 'not_found');
      if (inv.created_by !== c.acct.id) c.require('invite.create', inv.branch_id);
      const s = status(inv, kit.now());
      if (s === 'REVOKED') return;
      if (s !== 'PENDING' && s !== 'EXPIRED') throw new HttpError(409, 'invitation_closed', s);
      await q.query('UPDATE invitations SET revoked_at=$2 WHERE id=$1', [inv.id, kit.now()]);
      await kit.audit(q, c.clanId, c.acct.id, 'invitation.revoke', 'invitation', inv.id, null, null);
    });
    return reply.status(204).send();
  });

  const tokenBody = z.object({ token: z.string().min(20).max(200) });
  async function byToken(q: typeof db | any, token: string, lock = false) {
    const r = await q.query(`SELECT * FROM invitations WHERE token_hash=$1${lock ? ' FOR UPDATE' : ''}`, [hashToken(token)]);
    if (!r.rows[0]) throw new HttpError(404, 'invitation_not_found');
    return r.rows[0];
  }

  /** Public preview: only what the recipient needs to decide. No authentication, rate limited. */
  app.post('/invitations/preview', publicLimit, async (req) => {
    const { token } = tokenBody.parse(req.body);
    const inv = await byToken(db, token);
    const [clan, inviter, branch] = await Promise.all([
      db.query<any>('SELECT name FROM clans WHERE id=$1', [inv.clan_id]),
      db.query<any>('SELECT display_name FROM accounts WHERE id=$1', [inv.created_by]),
      inv.branch_id ? db.query<any>('SELECT name FROM branches WHERE id=$1', [inv.branch_id]) : Promise.resolve({ rows: [] as any[] }),
    ]);
    return {
      clanName: clan.rows[0].name, inviterName: inviter.rows[0].display_name, role: inv.role, branchName: branch.rows[0]?.name ?? null,
      message: inv.message, expiresAt: inv.expires_at, status: status(inv, kit.now()), restrictedToEmail: inv.email !== null,
      suggestsPersonLink: inv.person_id !== null,
    };
  });

  app.post('/invitations/accept', publicLimit, async (req) => {
    const acct = await kit.authenticate(req);
    const b = tokenBody.extend({ linkPerson: z.boolean().default(true) }).parse(req.body);
    return db.tx(async q => {
      const inv = await byToken(q, b.token, true);
      const s = status(inv, kit.now());
      if (s === 'ACCEPTED') {
        if (inv.accepted_by === acct.id) return { clanId: inv.clan_id, grantId: inv.grant_id, alreadyAccepted: true };
        throw new HttpError(410, 'invitation_used');
      }
      if (s !== 'PENDING') throw new HttpError(410, `invitation_${s.toLowerCase()}`);
      if (inv.email && inv.email !== acct.email) throw new HttpError(403, 'email_mismatch', 'This invitation is for a different email address');
      // An email restriction means "the owner of this mailbox": the address must be verified.
      if (inv.email && !acct.emailVerified) throw new HttpError(403, 'email_not_verified', 'Verify your email address first');
      // Re-check the inviter's authority now (they may have been revoked since inviting).
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [inv.clan_id]);
      const ctx = await kit.loadCtx(q, inv.clan_id);
      const scope = { clanId: inv.clan_id, branchId: inv.branch_id };
      const d = authorizeDelegation(ctx.grants, ctx.tree, inv.created_by, inv.role as Role, scope, kit.now());
      if (!d.allowed) throw new HttpError(410, 'inviter_lost_authority');
      // Duplicate handling: an existing effective grant that already covers this role+scope is reused.
      const wanted = ROLE_PERMISSIONS[inv.role as Role];
      const existing = ctx.effective.find(g => g.subjectId === acct.id && scopeContains(ctx.tree, g.scope, scope)
        && [...wanted].every(a => ROLE_PERMISSIONS[g.role].has(a)));
      let grantId = existing?.id;
      if (!grantId) {
        const parent = ctx.grants.find(g => g.id === d.grantId)!;
        const r = await q.query<any>(
          `INSERT INTO grants (clan_id, subject_id, role, branch_id, granted_by, granted_by_grant_id, created_at, expires_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [inv.clan_id, acct.id, inv.role, inv.branch_id, inv.created_by, d.grantId, kit.now(), parent.expiresAt]);
        grantId = r.rows[0].id;
        await kit.audit(q, inv.clan_id, acct.id, 'grant.create', 'grant', grantId!, null,
          { subject: acct.id, role: inv.role, branchId: inv.branch_id, viaInvitation: inv.id, viaGrant: d.grantId });
      }
      await q.query('UPDATE invitations SET accepted_at=$2, accepted_by=$3, grant_id=$4 WHERE id=$1', [inv.id, kit.now(), acct.id, grantId]);
      await kit.audit(q, inv.clan_id, acct.id, 'invitation.accept', 'invitation', inv.id, null, { grantId, reusedExistingGrant: !!existing });
      let personLink: string | null = null;
      if (inv.person_id && b.linkPerson) {
        const p = await q.query<any>('SELECT branch_id, state FROM persons WHERE id=$1', [inv.person_id]);
        const inviterCanEdit = authorizeWith(ctx.effective, ctx.tree, inv.created_by, 'person.edit', { clanId: inv.clan_id, branchId: p.rows[0].branch_id }).allowed;
        const taken = await q.query("SELECT 1 FROM person_links WHERE status='VERIFIED' AND (person_id=$1 OR (clan_id=$2 AND account_id=$3))", [inv.person_id, inv.clan_id, acct.id]);
        if (!taken.rows.length && SHARED_STATES.includes(p.rows[0].state)) {
          // Auto-verify only when the invitation was bound to the recipient's (verified) email and the
          // inviter may edit the person; an open link can be forwarded, so it only creates a request.
          const st = inviterCanEdit && inv.email ? 'VERIFIED' : 'PENDING';
          const l = await q.query<any>(
            `INSERT INTO person_links (clan_id, person_id, account_id, status, decided_by, decided_at) VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT DO NOTHING RETURNING id`,
            [inv.clan_id, inv.person_id, acct.id, st, st === 'VERIFIED' ? inv.created_by : null, st === 'VERIFIED' ? kit.now() : null]);
          personLink = l.rows[0]?.id ?? null;
          if (personLink) await kit.audit(q, inv.clan_id, acct.id, 'person_link.create', 'person_link', personLink, null, { personId: inv.person_id, status: st });
        }
      }
      return { clanId: inv.clan_id, grantId, alreadyAccepted: false, personLinkId: personLink };
    });
  });

  app.post('/invitations/decline', publicLimit, async (req, reply) => {
    const { token } = tokenBody.parse(req.body);
    await db.tx(async q => {
      const inv = await byToken(q, token, true);
      const s = status(inv, kit.now());
      if (s === 'DECLINED') return;
      if (s !== 'PENDING') throw new HttpError(409, 'invitation_closed', s);
      await q.query('UPDATE invitations SET declined_at=$2 WHERE id=$1', [inv.id, kit.now()]);
      await kit.audit(q, inv.clan_id, null as any, 'invitation.decline', 'invitation', inv.id, null, null);
    });
    return reply.status(204).send();
  });

  // ---- PersonIdentityLink -----------------------------------------------------
  app.post('/clans/:clanId/persons/:personId/link-requests', async (req, reply) => {
    const c = await kit.clanRequest(req);
    const p = await kit.visiblePerson(c, (req.params as any).personId);
    if (!SHARED_STATES.includes(p.state)) throw new HttpError(422, 'person_is_private');
    const out = await db.tx(async q => {
      const taken = await q.query("SELECT 1 FROM person_links WHERE status='VERIFIED' AND (person_id=$1 OR (clan_id=$2 AND account_id=$3))", [p.id, c.clanId, c.acct.id]);
      if (taken.rows.length) throw new HttpError(409, 'already_linked');
      try {
        const r = await q.query<any>('INSERT INTO person_links (clan_id, person_id, account_id) VALUES ($1,$2,$3) RETURNING id', [c.clanId, p.id, c.acct.id]);
        await kit.audit(q, c.clanId, c.acct.id, 'person_link.request', 'person_link', r.rows[0].id, null, { personId: p.id });
        return { id: r.rows[0].id, status: 'PENDING' };
      } catch (e: any) { if (e?.code === '23505') throw new HttpError(409, 'already_requested'); throw e; }
    });
    return reply.status(201).send(out);
  });

  app.get('/clans/:clanId/person-links', async (req) => {
    const c = await kit.clanRequest(req);
    const r = await db.query<any>(
      `SELECT l.*, p.full_name, p.branch_id, a.display_name FROM person_links l JOIN persons p ON p.id=l.person_id JOIN accounts a ON a.id=l.account_id
       WHERE l.clan_id=$1 ORDER BY l.created_at DESC LIMIT 500`, [c.clanId]);
    return r.rows.filter(x => x.account_id === c.acct.id || (c.can('person.read', x.branch_id) && (x.status === 'VERIFIED' || c.can('person.edit', x.branch_id))))
      .map(x => ({ id: x.id, personId: x.person_id, personName: x.full_name, accountId: x.account_id, accountName: x.display_name, status: x.status }));
  });

  app.post('/clans/:clanId/person-links/:id/decide', async (req) => {
    const c = await kit.clanRequest(req);
    const b = z.object({ decision: z.enum(['VERIFIED', 'REJECTED', 'REVOKED']) }).parse(req.body);
    const id = uuid.safeParse((req.params as any).id);
    if (!id.success) throw new HttpError(404, 'not_found');
    return db.tx(async q => {
      const r = await q.query<any>('SELECT l.*, p.branch_id FROM person_links l JOIN persons p ON p.id=l.person_id WHERE l.id=$1 AND l.clan_id=$2 FOR UPDATE OF l', [id.data, c.clanId]);
      const l = r.rows[0];
      if (!l) throw new HttpError(404, 'not_found');
      const self = l.account_id === c.acct.id;
      if (!(self && b.decision === 'REVOKED')) {
        c.require('person.edit', l.branch_id);
        if (self) throw new HttpError(403, 'forbidden', 'You cannot verify your own identity link');
      }
      const ok = (l.status === 'PENDING' && b.decision !== 'REVOKED') || (l.status === 'VERIFIED' && b.decision === 'REVOKED');
      if (!ok) throw new HttpError(409, 'illegal_transition');
      try {
        await q.query('UPDATE person_links SET status=$2, decided_by=$3, decided_at=$4 WHERE id=$1', [l.id, b.decision, c.acct.id, kit.now()]);
      } catch (e: any) { if (e?.code === '23505') throw new HttpError(409, 'already_linked'); throw e; }
      await kit.audit(q, c.clanId, c.acct.id, 'person_link.decide', 'person_link', l.id, { status: l.status }, { status: b.decision });
      return { id: l.id, status: b.decision };
    });
  });
}
