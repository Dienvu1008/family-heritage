import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { resolve as resolvePath } from 'node:path';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { z, ZodError } from 'zod';
import {
  authorizeWith, authorizeDelegation, authorizeRevocation, effectiveGrants, mapBranchTree, ROLES,
  type Action, type BranchTree, type Grant, type Role, type Scope,
} from '@fh/core';
import type { Db, Queryable } from './db.js';
import { hashPassword, hashToken, newToken, verifyPassword } from './security.js';
import { HttpError, SHARED_STATES, type AuthzCtx as Ctx, type ClanReq, type Kit, type Mailer } from './kit.js';
import { MemoryStorage, type Storage } from './storage.js';
import { registerClaims } from './routes/claims.js';
import { registerInvitations } from './routes/invitations.js';
import { registerMemorials } from './routes/memorials.js';
import { registerGraves } from './routes/graves.js';
import { registerMedia } from './routes/media.js';
import { registerNotes } from './routes/notes.js';
import { registerExport } from './routes/export.js';

export { HttpError };

export interface AppOptions {
  db: Db;
  authRateLimit?: { max: number; timeWindow: string };
  now?: () => Date;
  storage?: Storage;
  mailer?: Mailer;
  /** Base URL of the web client, used in invitation links. */
  publicUrl?: string;
  maxUploadBytes?: number;
  logger?: boolean;
  /** Add the Secure attribute to the session cookie (required in production behind HTTPS). */
  secureCookies?: boolean;
  /** Directory of the built web client to serve at "/". */
  webDir?: string;
  /** Set when behind a reverse proxy so rate limits use the client IP. */
  trustProxy?: boolean;
}

/** Transactional outbox: mail is queued in the caller's transaction and delivered by the mail job. */
export const outboxMailer = (db: Db): Mailer => ({
  send: async (to, subject, body, q) => {
    // Header injection guard: subjects come from user-controlled names.
    const safeSubject = subject.replace(/[\r\n]+/g, ' ').slice(0, 250);
    await (q ?? db).query("INSERT INTO outbox (channel, recipient, subject, body) VALUES ('EMAIL',$1,$2,$3)", [to, safeSubject, body]);
  },
});

const SESSION_DAYS = 30;

/** A delegated grant never outlives the grant that authorised it (a temporary admin cannot mint permanent ones). */
export function capExpiry(requested: Date | null, parent: Grant): Date | null {
  if (!parent.expiresAt) return requested;
  return requested && requested < parent.expiresAt ? requested : parent.expiresAt;
}

const email = z.email().transform(s => s.trim().toLowerCase());
const password = z.string().min(10).max(200);
const uuid = z.uuid();

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const { db } = opts;
  const now = opts.now ?? (() => new Date());
  // Default request logging records method/url/status only: no bodies, no Authorization header.
  // trustProxy = 1 hop: only the address added by our own reverse proxy is trusted (X-Forwarded-For
  // entries supplied by clients cannot spoof the rate-limit key).
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 1_000_000, trustProxy: opts.trustProxy ? (_addr: string, hop: number) => hop === 0 : false });
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"], // Leaflet sets inline styles on map tiles
        imgSrc: ["'self'", 'data:', 'blob:', 'https://tile.openstreetmap.org'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  });
  if (opts.webDir) {
    const { default: fastifyStatic } = await import('@fastify/static');
    await app.register(fastifyStatic, { root: resolvePath(opts.webDir), index: ['index.html'], wildcard: false });
  }
  await app.register(rateLimit, { global: false });
  const authLimit = { config: { rateLimit: opts.authRateLimit ?? { max: 10, timeWindow: '1 minute' } } };

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.code, message: err.message });
    if (err instanceof ZodError) return reply.status(400).send({ error: 'validation_failed', issues: err.issues.map(i => ({ path: i.path, message: i.message })) });
    if ((err as any).statusCode === 429) return reply.status(429).send({ error: 'rate_limited' });
    // Unique-constraint races (e.g. two concurrent approvals) are conflicts, not server errors.
    if ((err as any).code === '23505') return reply.status(409).send({ error: 'conflict' });
    if ((err as any).statusCode && (err as any).statusCode < 500) return reply.status((err as any).statusCode).send({ error: 'bad_request' });
    app.log.error(err);
    return reply.status(500).send({ error: 'internal_error' }); // never leak internals
  });

  // ---- authentication --------------------------------------------------------
  // Sessions: opaque random tokens, stored hashed. Browsers use an HttpOnly SameSite=Strict cookie
  // (token never readable by JavaScript); API clients may send "Authorization: Bearer".
  // Cookie-authenticated state-changing requests must carry "X-FH-CSRF: 1" (a custom header cannot be
  // sent cross-origin without a CORS preflight, which this API never allows).
  const COOKIE = 'fh_session';
  const sessionToken = (req: FastifyRequest): { token: string; viaCookie: boolean } | null => {
    const h = req.headers.authorization;
    if (h?.startsWith('Bearer ')) return { token: h.slice(7), viaCookie: false };
    const m = (req.headers.cookie ?? '').match(/(?:^|;\s*)fh_session=([A-Za-z0-9_-]{20,100})/);
    return m ? { token: m[1]!, viaCookie: true } : null;
  };
  const setCookie = (reply: any, token: string, maxAgeSec: number) =>
    reply.header('set-cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${opts.secureCookies ? '; Secure' : ''}`);

  async function authenticate(req: FastifyRequest) {
    const t = sessionToken(req);
    if (!t) throw new HttpError(401, 'unauthenticated');
    if (t.viaCookie && !['GET', 'HEAD'].includes(req.method) && req.headers['x-fh-csrf'] !== '1') throw new HttpError(403, 'csrf_check_failed');
    const r = await db.query<any>(
      `SELECT a.id, a.email, a.display_name, a.email_verified_at FROM sessions s JOIN accounts a ON a.id = s.account_id
       WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > $2`, [hashToken(t.token), now()]);
    const a = r.rows[0];
    if (!a) throw new HttpError(401, 'unauthenticated');
    return { id: a.id as string, email: a.email as string, displayName: a.display_name as string, emailVerified: a.email_verified_at != null };
  }

  async function newSession(q: Queryable, accountId: string) {
    const token = newToken();
    const expires = new Date(now().getTime() + SESSION_DAYS * 86400_000);
    await q.query('INSERT INTO sessions (account_id, token_hash, expires_at) VALUES ($1,$2,$3)', [accountId, hashToken(token), expires]);
    return { token, expiresAt: expires };
  }

  const DUMMY_HASH = await hashPassword('dummy-password-for-timing');

  app.post('/auth/register', authLimit, async (req, reply) => {
    const b = z.object({ email, password, displayName: z.string().trim().min(1).max(200) }).parse(req.body);
    try {
      const r = await db.tx(async q => {
        const ins = await q.query<any>('INSERT INTO accounts (email, password_hash, display_name) VALUES ($1,$2,$3) RETURNING id',
          [b.email, await hashPassword(b.password), b.displayName]);
        await sendVerification(q, ins.rows[0].id, b.email);
        return { id: ins.rows[0].id as string, ...(await newSession(q, ins.rows[0].id)) };
      });
      setCookie(reply, r.token, SESSION_DAYS * 86400);
      return reply.status(201).send({ accountId: r.id, token: r.token, expiresAt: r.expiresAt });
    } catch (e: any) {
      if (e?.code === '23505') throw new HttpError(409, 'email_taken');
      throw e;
    }
  });

  app.post('/auth/login', authLimit, async (req, reply) => {
    const b = z.object({ email, password: z.string().max(200) }).parse(req.body);
    const r = await db.query<any>('SELECT id, password_hash FROM accounts WHERE email = $1', [b.email]);
    const row = r.rows[0];
    const ok = await verifyPassword(b.password, row?.password_hash ?? DUMMY_HASH); // constant work either way
    if (!row || !ok) throw new HttpError(401, 'invalid_credentials');
    const s = await newSession(db, row.id);
    setCookie(reply, s.token, SESSION_DAYS * 86400);
    return { token: s.token, expiresAt: s.expiresAt };
  });

  app.post('/auth/logout', async (req, reply) => {
    await authenticate(req);
    await db.query('UPDATE sessions SET revoked_at = $2 WHERE token_hash = $1', [hashToken(sessionToken(req)!.token), now()]);
    setCookie(reply, '', 0);
    return reply.status(204).send();
  });

  /** Sign out everywhere (e.g. lost phone). */
  app.post('/auth/logout-all', async (req, reply) => {
    const acct = await authenticate(req);
    await db.query('UPDATE sessions SET revoked_at = $2 WHERE account_id = $1 AND revoked_at IS NULL', [acct.id, now()]);
    setCookie(reply, '', 0);
    return reply.status(204).send();
  });

  app.post('/auth/change-password', authLimit, async (req, reply) => {
    const acct = await authenticate(req);
    const b = z.object({ currentPassword: z.string().max(200), newPassword: password }).parse(req.body);
    const r = await db.query<any>('SELECT password_hash FROM accounts WHERE id=$1', [acct.id]);
    if (!(await verifyPassword(b.currentPassword, r.rows[0].password_hash))) throw new HttpError(401, 'invalid_credentials');
    const t = sessionToken(req)!;
    await db.tx(async q => {
      await q.query('UPDATE accounts SET password_hash=$2 WHERE id=$1', [acct.id, await hashPassword(b.newPassword)]);
      await q.query('UPDATE sessions SET revoked_at=$3 WHERE account_id=$1 AND token_hash<>$2 AND revoked_at IS NULL', [acct.id, hashToken(t.token), now()]);
    });
    return reply.status(204).send();
  });

  // Account recovery: single-use, 1-hour token by email. The response never reveals whether the email exists.
  app.post('/auth/password-reset/request', authLimit, async (req, reply) => {
    const b = z.object({ email }).parse(req.body);
    const r = await db.query<any>('SELECT id FROM accounts WHERE email=$1', [b.email]);
    // Per-account throttle (inbox flooding): at most 3 reset mails per hour.
    const recent = r.rows[0]
      ? (await db.query<any>("SELECT count(*)::int AS n FROM password_resets WHERE account_id=$1 AND created_at > $2", [r.rows[0].id, new Date(now().getTime() - 3600_000)])).rows[0].n
      : 0;
    if (r.rows[0] && recent < 3) {
      const token = newToken();
      await db.query('INSERT INTO password_resets (account_id, token_hash, expires_at) VALUES ($1,$2,$3)',
        [r.rows[0].id, hashToken(token), new Date(now().getTime() + 3600_000)]);
      await kit.mailer.send(b.email, 'Đặt lại mật khẩu Family Heritage',
        `Mở liên kết sau trong vòng 1 giờ để đặt mật khẩu mới:\n${kit.publicUrl}/#/reset/${token}\n\nNếu bạn không yêu cầu, hãy bỏ qua thư này.`);
    }
    return reply.status(202).send({ ok: true });
  });

  app.post('/auth/password-reset/confirm', authLimit, async (req, reply) => {
    const b = z.object({ token: z.string().min(20).max(200), newPassword: password }).parse(req.body);
    await db.tx(async q => {
      const r = await q.query<any>('SELECT * FROM password_resets WHERE token_hash=$1 FOR UPDATE', [hashToken(b.token)]);
      const pr = r.rows[0];
      if (!pr || pr.used_at || new Date(pr.expires_at) <= now()) throw new HttpError(410, 'reset_token_invalid');
      await q.query('UPDATE password_resets SET used_at=$2 WHERE id=$1', [pr.id, now()]);
      // Receiving the reset mail proves control of the address.
      await q.query('UPDATE accounts SET password_hash=$2, email_verified_at=coalesce(email_verified_at, $3) WHERE id=$1',
        [pr.account_id, await hashPassword(b.newPassword), now()]);
      await q.query('UPDATE sessions SET revoked_at=$2 WHERE account_id=$1 AND revoked_at IS NULL', [pr.account_id, now()]);
    });
    return reply.status(204).send();
  });

  // Email verification: required before an account can receive grants by email or accept an
  // email-restricted invitation (otherwise anyone could pre-register someone else's address).
  async function sendVerification(q: Queryable, accountId: string, address: string) {
    const token = newToken();
    await q.query('INSERT INTO email_verifications (account_id, email, token_hash, expires_at) VALUES ($1,$2,$3,$4)',
      [accountId, address, hashToken(token), new Date(now().getTime() + 7 * 86400_000)]);
    await kit.mailer.send(address, 'Xác nhận email Family Heritage',
      `Mở liên kết sau để xác nhận địa chỉ email của bạn (hiệu lực 7 ngày):\n${kit.publicUrl}/#/verify/${token}`, q);
  }

  app.post('/auth/verify-email', authLimit, async (req, reply) => {
    const b = z.object({ token: z.string().min(20).max(200) }).parse(req.body);
    await db.tx(async q => {
      const r = await q.query<any>('SELECT v.*, a.email AS current_email FROM email_verifications v JOIN accounts a ON a.id=v.account_id WHERE v.token_hash=$1 FOR UPDATE OF v', [hashToken(b.token)]);
      const v = r.rows[0];
      if (!v || v.used_at || new Date(v.expires_at) <= now() || v.email !== v.current_email) throw new HttpError(410, 'verification_token_invalid');
      await q.query('UPDATE email_verifications SET used_at=$2 WHERE id=$1', [v.id, now()]);
      await q.query('UPDATE accounts SET email_verified_at=coalesce(email_verified_at, $2) WHERE id=$1', [v.account_id, now()]);
    });
    return reply.status(204).send();
  });

  app.post('/auth/verify-email/resend', authLimit, async (req, reply) => {
    const acct = await authenticate(req);
    if (acct.emailVerified) return reply.status(204).send();
    const n = (await db.query<any>('SELECT count(*)::int AS n FROM email_verifications WHERE account_id=$1 AND created_at > $2',
      [acct.id, new Date(now().getTime() - 3600_000)])).rows[0].n;
    if (n >= 3) throw new HttpError(429, 'rate_limited');
    await db.tx(q => sendVerification(q, acct.id, acct.email));
    return reply.status(204).send();
  });

  app.get('/me', async (req) => authenticate(req));

  // ---- authorization context --------------------------------------------------
  async function loadCtx(q: Queryable, clanId: string): Promise<Ctx> {
    const [g, b] = await Promise.all([
      q.query<any>('SELECT * FROM grants WHERE clan_id = $1', [clanId]),
      q.query<any>('SELECT id, parent_id FROM branches WHERE clan_id = $1', [clanId]),
    ]);
    const grants: Grant[] = g.rows.map(r => ({
      id: r.id, subjectId: r.subject_id, role: r.role as Role,
      scope: { clanId: r.clan_id, branchId: r.branch_id }, grantedByGrantId: r.granted_by_grant_id, grantedBy: r.granted_by, createdAt: new Date(r.created_at),
      expiresAt: r.expires_at ? new Date(r.expires_at) : null, revokedAt: r.revoked_at ? new Date(r.revoked_at) : null,
    }));
    const tree = mapBranchTree(b.rows.map(r => ({ clanId, branchId: r.id, parentId: r.parent_id })));
    return { grants, tree, branchIds: b.rows.map(r => r.id), effective: effectiveGrants(grants, tree, now()) };
  }

  /** Authenticated + member of the clan (else 404: do not reveal clan existence). */
  async function clanRequest(req: FastifyRequest, q: Queryable = db): Promise<ClanReq> {
    const acct = await authenticate(req);
    const clanId = uuid.safeParse((req.params as any).clanId);
    if (!clanId.success) throw new HttpError(404, 'not_found');
    const ctx = await loadCtx(q, clanId.data);
    if (!ctx.effective.some(g => g.subjectId === acct.id)) throw new HttpError(404, 'not_found');
    const scope = (branchId: string | null = null): Scope => ({ clanId: clanId.data, branchId });
    const can = (action: Action, branchId: string | null = null) =>
      authorizeWith(ctx.effective, ctx.tree, acct.id, action, scope(branchId)).allowed;
    const require = (action: Action, branchId: string | null = null) => {
      if (!can(action, branchId)) throw new HttpError(403, 'forbidden', `Missing permission ${action}`);
    };
    const checkBranch = (branchId: string | null | undefined) => {
      if (branchId && ctx.tree.parentOf(clanId.data, branchId) === undefined) throw new HttpError(400, 'unknown_branch');
    };
    // Which branches may the caller read persons in?
    const readAll = can('person.read', null);
    const readBranches = readAll ? ctx.branchIds : ctx.branchIds.filter(b => can('person.read', b));
    return { acct, clanId: clanId.data, ctx, scope, can, require, checkBranch, readAll, readBranches } satisfies ClanReq;
  }

  async function audit(q: Queryable, clanId: string | null, actor: string, action: string, targetType: string, targetId: string | null,
    before: unknown, after: unknown, reason?: string) {
    await q.query(
      'INSERT INTO audit_log (clan_id, actor_id, action, target_type, target_id, before, after, reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [clanId, actor, action, targetType, targetId, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after), reason ?? null]);
  }

  /** SQL predicate for persons the caller may see. Params: $1 clan, $2 readable branch ids, $3 read-all, $4 me. */
  const VISIBLE = (alias = 'p') => `(${alias}.clan_id = $1 AND (
      (${alias}.state IN (${SHARED_STATES.map(s => `'${s}'`).join(',')})
        AND ($3::boolean OR ${alias}.branch_id = ANY($2::uuid[]) OR ${alias}.branch_id IS NULL))
      OR (${alias}.owner_id = $4 AND ${alias}.state NOT IN (${SHARED_STATES.map(s => `'${s}'`).join(',')}))))`;
  // Owners see their own *personal* records only. Once shared, visibility follows clan scope like any
  // other record, so moving a record or narrowing someone's scope takes effect (INV-PR-1, INV-GV-2).
  const visParams = (c: ClanReq) => [c.clanId, c.readBranches, c.readAll, c.acct.id];

  // ---- clans & branches -------------------------------------------------------
  app.post('/clans', async (req, reply) => {
    const acct = await authenticate(req);
    const b = z.object({ name: z.string().trim().min(1).max(200), description: z.string().max(5000).default('') }).parse(req.body);
    const out = await db.tx(async q => {
      const c = await q.query<any>('INSERT INTO clans (name, description, created_by) VALUES ($1,$2,$3) RETURNING id', [b.name, b.description, acct.id]);
      const clanId = c.rows[0].id as string;
      const g = await q.query<any>("INSERT INTO grants (clan_id, subject_id, role, granted_by, created_at) VALUES ($1,$2,'CLAN_ADMIN',$2,$3) RETURNING id", [clanId, acct.id, now()]);
      await audit(q, clanId, acct.id, 'clan.create', 'clan', clanId, null, { name: b.name });
      await audit(q, clanId, acct.id, 'grant.create', 'grant', g.rows[0].id, null, { role: 'CLAN_ADMIN', subject: acct.id });
      return { id: clanId, name: b.name };
    });
    return reply.status(201).send(out);
  });

  app.get('/clans', async (req) => {
    const acct = await authenticate(req);
    const ids = await db.query<any>('SELECT DISTINCT clan_id FROM grants WHERE subject_id = $1', [acct.id]);
    const out: Array<{ id: string; name: string; roles: Array<{ role: Role; branchId: string | null }> }> = [];
    for (const { clan_id } of ids.rows) {
      const ctx = await loadCtx(db, clan_id);
      const mine = ctx.effective.filter(g => g.subjectId === acct.id);
      if (!mine.length) continue;
      const c = await db.query<any>('SELECT name FROM clans WHERE id = $1', [clan_id]);
      out.push({ id: clan_id, name: c.rows[0].name, roles: mine.map(g => ({ role: g.role, branchId: g.scope.branchId })) });
    }
    return out;
  });

  app.get('/clans/:clanId/branches', async (req) => {
    const c = await clanRequest(req);
    return (await db.query('SELECT id, parent_id AS "parentId", name FROM branches WHERE clan_id = $1 ORDER BY name', [c.clanId])).rows;
  });

  app.post('/clans/:clanId/branches', async (req, reply) => {
    const c = await clanRequest(req);
    const b = z.object({ name: z.string().trim().min(1).max(200), parentId: uuid.nullable().default(null) }).parse(req.body);
    c.checkBranch(b.parentId);
    c.require('branch.manage', b.parentId); // managing under a parent; root branches need clan scope
    const out = await db.tx(async q => {
      const r = await q.query<any>('INSERT INTO branches (clan_id, parent_id, name) VALUES ($1,$2,$3) RETURNING id', [c.clanId, b.parentId, b.name]);
      await audit(q, c.clanId, c.acct.id, 'branch.create', 'branch', r.rows[0].id, null, b);
      return { id: r.rows[0].id, name: b.name, parentId: b.parentId };
    });
    return reply.status(201).send(out);
  });

  // ---- persons ---------------------------------------------------------------
  const personDto = (r: any) => ({
    id: r.id, fullName: r.full_name, givenName: r.given_name, familyName: r.family_name, sex: r.sex,
    branchId: r.branch_id, state: r.state, isDeceased: r.is_deceased, ownerId: r.owner_id,
    private: !SHARED_STATES.includes(r.state),
  });

  app.post('/clans/:clanId/persons', async (req, reply) => {
    const c = await clanRequest(req);
    const b = z.object({
      fullName: z.string().trim().min(1).max(300), givenName: z.string().max(200).nullish(), familyName: z.string().max(200).nullish(),
      sex: z.enum(['MALE', 'FEMALE', 'OTHER', 'UNKNOWN']).default('UNKNOWN'), branchId: uuid.nullable().default(null),
      isDeceased: z.boolean().nullish(), state: z.enum(['PERSONAL', 'SHARED']).default('SHARED'),
    }).parse(req.body);
    c.checkBranch(b.branchId);
    if (b.state === 'SHARED') c.require('person.edit', b.branchId);
    else if (b.branchId) c.require('person.read', b.branchId); // personal workspace: any member, inside readable scope
    const out = await db.tx(async q => {
      const r = await q.query<any>(
        `INSERT INTO persons (clan_id, branch_id, owner_id, state, full_name, given_name, family_name, sex, is_deceased)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [c.clanId, b.branchId, c.acct.id, b.state, b.fullName, b.givenName ?? null, b.familyName ?? null, b.sex, b.isDeceased ?? null]);
      // Audit never copies private content into the shared audit trail.
      await audit(q, c.clanId, c.acct.id, 'person.create', 'person', r.rows[0].id, null,
        b.state === 'PERSONAL' ? { state: 'PERSONAL' } : personDto(r.rows[0]));
      return personDto(r.rows[0]);
    });
    return reply.status(201).send(out);
  });

  app.get('/clans/:clanId/persons', async (req) => {
    const c = await clanRequest(req);
    const qs = z.object({ q: z.string().trim().max(100).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }).parse(req.query);
    const like = qs.q ? `%${qs.q.toLowerCase().replace(/[\\%_]/g, m => '\\' + m)}%` : '%';
    const r = await db.query(
      `SELECT p.* FROM persons p WHERE ${VISIBLE()} AND lower(p.full_name) LIKE $5 ESCAPE '\\' ORDER BY p.full_name LIMIT $6`,
      [...visParams(c), like, qs.limit]);
    return r.rows.map(personDto);
  });

  async function visiblePerson(c: ClanReq, id: string, q: Queryable = db) {
    if (!uuid.safeParse(id).success) throw new HttpError(404, 'not_found');
    const r = await q.query<any>(`SELECT p.* FROM persons p WHERE p.id = $5 AND ${VISIBLE()}`, [...visParams(c), id]);
    if (!r.rows[0]) throw new HttpError(404, 'not_found');
    return r.rows[0];
  }

  app.get('/clans/:clanId/persons/:personId', async (req) => {
    const c = await clanRequest(req);
    return personDto(await visiblePerson(c, (req.params as any).personId));
  });

  // Ancestors / descendants. Traversal only passes through persons the caller may see.
  async function walk(req: FastifyRequest, dir: 'up' | 'down') {
    const c = await clanRequest(req);
    const start = await visiblePerson(c, (req.params as any).personId);
    const depth = z.object({ depth: z.coerce.number().int().min(1).max(30).default(10) }).parse(req.query).depth;
    const [from, to] = dir === 'up' ? ['person_b', 'person_a'] : ['person_a', 'person_b'];
    const nodes = await db.query<any>(
      `WITH RECURSIVE walk(id, depth) AS (
         SELECT $5::uuid, 0
         UNION
         SELECT r.${to}, walk.depth + 1 FROM walk
           JOIN relationships r ON r.clan_id = $1 AND r.type = 'PARENT_CHILD' AND r.${from} = walk.id
           JOIN persons p ON p.id = r.${to} AND ${VISIBLE()}
         WHERE walk.depth < $6)
       SELECT p.*, min(w.depth) AS generation FROM walk w JOIN persons p ON p.id = w.id AND p.clan_id = $1
       GROUP BY p.id ORDER BY generation, p.full_name`, [...visParams(c), start.id, depth]);
    const ids = nodes.rows.map(r => r.id);
    const edges = await db.query<any>(
      `SELECT id, person_a AS "parentId", person_b AS "childId", subtype, certainty FROM relationships
       WHERE clan_id = $1 AND type = 'PARENT_CHILD' AND person_a = ANY($2::uuid[]) AND person_b = ANY($2::uuid[])`, [c.clanId, ids]);
    return { root: start.id, nodes: nodes.rows.map(r => ({ ...personDto(r), generation: Number(r.generation) })), edges: edges.rows };
  }
  app.get('/clans/:clanId/persons/:personId/ancestors', (req) => walk(req, 'up'));
  app.get('/clans/:clanId/persons/:personId/descendants', (req) => walk(req, 'down'));

  // ---- relationships ---------------------------------------------------------
  app.post('/clans/:clanId/relationships', async (req, reply) => {
    const c = await clanRequest(req);
    const b = z.object({
      type: z.enum(['PARENT_CHILD', 'SPOUSE']), personA: uuid, personB: uuid,
      subtype: z.enum(['BIOLOGICAL', 'ADOPTIVE', 'STEP', 'FOSTER', 'UNKNOWN', 'MARRIAGE', 'PARTNERSHIP']).default('UNKNOWN'),
      certainty: z.enum(['OFFICIAL', 'REPORTED', 'UNCERTAIN', 'DISPUTED']).default('REPORTED'),
      startDate: z.string().max(40).nullish(), endDate: z.string().max(40).nullish(), note: z.string().max(2000).default(''),
    }).parse(req.body);
    if (b.personA === b.personB) throw new HttpError(422, 'self_relationship');
    const validSub = b.type === 'PARENT_CHILD' ? ['BIOLOGICAL', 'ADOPTIVE', 'STEP', 'FOSTER', 'UNKNOWN'] : ['MARRIAGE', 'PARTNERSHIP', 'UNKNOWN'];
    if (!validSub.includes(b.subtype)) throw new HttpError(422, 'invalid_subtype');

    const out = await db.tx(async q => {
      // Serialise relationship writes per clan so cycle checks cannot race.
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [c.clanId]);
      const a = await visiblePerson(c, b.personA, q);
      const d = await visiblePerson(c, b.personB, q);
      for (const p of [a, d]) if (!SHARED_STATES.includes(p.state)) throw new HttpError(422, 'private_person_in_relationship');
      // Parentage belongs to the child's record: PARENT_CHILD needs edit rights on the child's branch.
      // A marriage may join branches: SPOUSE needs edit rights on either side; the other must be visible.
      const canEdit = b.type === 'PARENT_CHILD'
        ? c.can('relationship.edit', d.branch_id)
        : c.can('relationship.edit', a.branch_id) || c.can('relationship.edit', d.branch_id);
      if (!canEdit) throw new HttpError(403, 'forbidden', 'Missing permission relationship.edit');
      // Recording an edge as OFFICIAL is a review decision.
      if (b.certainty === 'OFFICIAL' && !c.can('claim.review', a.branch_id) && !c.can('claim.review', d.branch_id)) {
        throw new HttpError(403, 'forbidden', 'Missing permission claim.review');
      }
      // Callers who cannot read the whole clan get one generic conflict code, so rejections cannot be
      // used to probe relationships between persons they cannot see.
      const conflict = (code: string, msg?: string) => (c.readAll ? new HttpError(422, code, msg) : new HttpError(422, 'relationship_conflict'));
      let [pa, pb] = [b.personA, b.personB];
      if (b.type === 'SPOUSE' && pa > pb) [pa, pb] = [pb, pa];
      if (b.type === 'PARENT_CHILD') {
        const cyc = await q.query(
          // All ancestors of the new parent (UNION de-duplicates ids, so this always terminates and has
          // no depth cut-off that could let a long cycle through). The new edge would create a cycle
          // iff the child is among them.
          `WITH RECURSIVE up(id) AS (
             SELECT $2::uuid
             UNION SELECT r.person_a FROM up JOIN relationships r
               ON r.clan_id = $1 AND r.type = 'PARENT_CHILD' AND r.person_b = up.id)
           SELECT 1 FROM up WHERE id = $3::uuid LIMIT 1`, [c.clanId, pa, pb]);
        if (cyc.rows.length) throw conflict('relationship_cycle', 'A person cannot be their own ancestor');
        if (b.subtype === 'BIOLOGICAL') {
          const n = await q.query<any>("SELECT count(*)::int AS n FROM relationships WHERE clan_id=$1 AND type='PARENT_CHILD' AND subtype='BIOLOGICAL' AND person_b=$2", [c.clanId, pb]);
          if (n.rows[0].n >= 2) throw conflict('too_many_biological_parents');
        }
      }
      try {
        const r = await q.query<any>(
          `INSERT INTO relationships (clan_id, type, person_a, person_b, subtype, certainty, start_date, end_date, note, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [c.clanId, b.type, pa, pb, b.subtype, b.certainty, b.startDate ?? null, b.endDate ?? null, b.note, c.acct.id]);
        await audit(q, c.clanId, c.acct.id, 'relationship.create', 'relationship', r.rows[0].id, null, { ...b, personA: pa, personB: pb });
        return { id: r.rows[0].id, type: b.type, personA: pa, personB: pb, subtype: b.subtype, certainty: b.certainty };
      } catch (e: any) {
        if (e?.code === '23505') throw c.readAll ? new HttpError(409, 'duplicate_relationship') : new HttpError(422, 'relationship_conflict');
        throw e;
      }
    });
    return reply.status(201).send(out);
  });

  app.get('/clans/:clanId/persons/:personId/relationships', async (req) => {
    const c = await clanRequest(req);
    const p = await visiblePerson(c, (req.params as any).personId);
    const r = await db.query<any>(
      `SELECT r.id, r.type, r.person_a AS "personA", r.person_b AS "personB", r.subtype, r.certainty, r.start_date AS "startDate", r.end_date AS "endDate"
       FROM relationships r
       JOIN persons pa ON pa.id = r.person_a AND pa.clan_id = $1
       JOIN persons pb ON pb.id = r.person_b AND pb.clan_id = $1
       WHERE r.clan_id = $1 AND (r.person_a = $5 OR r.person_b = $5) AND ${VISIBLE('pa')} AND ${VISIBLE('pb')}`,
      [...visParams(c), p.id]);
    return r.rows;
  });

  /** Certainty changes keep the edge (history is never deleted) and are audited with a reason. */
  app.post('/clans/:clanId/relationships/:id/certainty', async (req) => {
    const c = await clanRequest(req);
    const b = z.object({ certainty: z.enum(['OFFICIAL', 'REPORTED', 'UNCERTAIN', 'DISPUTED']), reason: z.string().trim().min(1).max(2000) }).parse(req.body);
    const id = uuid.safeParse((req.params as any).id);
    if (!id.success) throw new HttpError(404, 'not_found');
    return db.tx(async q => {
      const r = await q.query<any>('SELECT * FROM relationships WHERE id=$1 AND clan_id=$2 FOR UPDATE', [id.data, c.clanId]);
      const rel = r.rows[0];
      if (!rel) throw new HttpError(404, 'not_found');
      const a = await visiblePerson(c, rel.person_a, q), d = await visiblePerson(c, rel.person_b, q);
      // Making a relationship OFFICIAL, or changing one that is OFFICIAL, is a review decision.
      const action = b.certainty === 'OFFICIAL' || rel.certainty === 'OFFICIAL' ? 'claim.review' : 'relationship.edit';
      if (!c.can(action, a.branch_id) && !c.can(action, d.branch_id)) throw new HttpError(403, 'forbidden', `Missing permission ${action}`);
      await q.query('UPDATE relationships SET certainty=$2 WHERE id=$1', [rel.id, b.certainty]);
      await audit(q, c.clanId, c.acct.id, 'relationship.certainty', 'relationship', rel.id, { certainty: rel.certainty }, { certainty: b.certainty }, b.reason);
      return { id: rel.id, certainty: b.certainty };
    });
  });

  /** Publish a personal person into the shared tree, or move a person to another branch. */
  app.patch('/clans/:clanId/persons/:personId', async (req) => {
    const c = await clanRequest(req);
    const b = z.object({ state: z.literal('SHARED').optional(), branchId: uuid.nullable().optional(), reason: z.string().max(1000).optional() }).parse(req.body);
    return db.tx(async q => {
      const p = await visiblePerson(c, (req.params as any).personId, q);
      const targetBranch = b.branchId !== undefined ? b.branchId : p.branch_id;
      c.checkBranch(targetBranch);
      const wasShared = SHARED_STATES.includes(p.state);
      if (!wasShared) {
        if (p.owner_id !== c.acct.id) throw new HttpError(404, 'not_found');
        if (b.state === 'SHARED') c.require('person.edit', targetBranch);
      } else {
        c.require('person.edit', p.branch_id);
        if (b.branchId !== undefined) c.require('person.edit', targetBranch);
      }
      const state = b.state && !wasShared ? 'SHARED' : p.state;
      const r = await q.query<any>('UPDATE persons SET state=$2, branch_id=$3, updated_at=$4 WHERE id=$1 RETURNING *', [p.id, state, targetBranch, now()]);
      if (SHARED_STATES.includes(state)) {
        await audit(q, c.clanId, c.acct.id, wasShared ? 'person.move' : 'person.publish', 'person', p.id,
          wasShared ? { branchId: p.branch_id } : null, personDto(r.rows[0]), b.reason);
      }
      return personDto(r.rows[0]);
    });
  });

  /** What the caller may do, for UI indicators only. The server re-checks every request. */
  app.get('/clans/:clanId/me', async (req) => {
    const c = await clanRequest(req);
    const clan = await db.query<any>('SELECT id, name, description, created_at FROM clans WHERE id=$1', [c.clanId]);
    const actions: Action[] = ['clan.manage', 'branch.manage', 'person.read', 'person.edit', 'relationship.edit', 'claim.submit',
      'claim.review', 'grant.create', 'grant.revoke', 'invite.create', 'audit.read', 'media.upload', 'media.read', 'grave.read_exact'];
    const at = (b: string | null) => actions.filter(a => c.can(a, b));
    return {
      clan: clan.rows[0],
      roles: c.ctx.effective.filter(g => g.subjectId === c.acct.id).map(g => ({ id: g.id, role: g.role, branchId: g.scope.branchId, expiresAt: g.expiresAt })),
      permissions: { clan: at(null), branches: Object.fromEntries(c.ctx.branchIds.map(b => [b, at(b)])) },
    };
  });

  // ---- grants (delegation) ----------------------------------------------------
  app.post('/clans/:clanId/grants', async (req, reply) => {
    const c = await clanRequest(req);
    const b = z.object({
      subjectEmail: email, role: z.enum(ROLES), branchId: uuid.nullable().default(null),
      expiresAt: z.coerce.date().nullish(), reason: z.string().max(500).optional(),
    }).parse(req.body);
    c.checkBranch(b.branchId);
    if (b.expiresAt && b.expiresAt <= now()) throw new HttpError(422, 'expiry_in_past');
    // Cheap pre-check so callers without any delegation right learn nothing about accounts.
    if (!authorizeDelegation(c.ctx.grants, c.ctx.tree, c.acct.id, b.role, c.scope(b.branchId), now()).allowed) {
      throw new HttpError(403, 'forbidden', 'Delegation denied');
    }
    const out = await db.tx(async q => {
      // Re-check under the clan lock with fresh state (no TOCTOU with concurrent revocations).
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [c.clanId]);
      const fresh = await loadCtx(q, c.clanId);
      const d = authorizeDelegation(fresh.grants, fresh.tree, c.acct.id, b.role, c.scope(b.branchId), now());
      if (!d.allowed) throw new HttpError(403, 'forbidden', `Delegation denied: ${d.reason}`);
      // Only verified addresses can receive grants by email (prevents pre-registering someone's address).
      const subject = await q.query<any>('SELECT id FROM accounts WHERE email = $1 AND email_verified_at IS NOT NULL', [b.subjectEmail]);
      if (!subject.rows[0]) throw new HttpError(404, 'verified_account_not_found', 'No account with this verified email. Send an invitation instead.');
      const expiresAt = capExpiry(b.expiresAt ?? null, fresh.grants.find(g => g.id === d.grantId)!);
      const r = await q.query<any>(
        `INSERT INTO grants (clan_id, subject_id, role, branch_id, granted_by, granted_by_grant_id, expires_at, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [c.clanId, subject.rows[0].id, b.role, b.branchId, c.acct.id, d.grantId, expiresAt, now()]);
      await audit(q, c.clanId, c.acct.id, 'grant.create', 'grant', r.rows[0].id, null,
        { subject: subject.rows[0].id, role: b.role, branchId: b.branchId, expiresAt, viaGrant: d.grantId }, b.reason);
      return { id: r.rows[0].id, role: b.role, branchId: b.branchId, expiresAt };
    });
    return reply.status(201).send(out);
  });

  app.get('/clans/:clanId/grants', async (req) => {
    const c = await clanRequest(req);
    const visible = c.ctx.grants
      .filter(g => authorizeWith(c.ctx.effective, c.ctx.tree, c.acct.id, 'audit.read', g.scope).allowed || g.subjectId === c.acct.id);
    const names = await db.query<any>('SELECT id, display_name, email FROM accounts WHERE id = ANY($1::uuid[])',
      [[...new Set(visible.flatMap(g => [g.subjectId, g.grantedBy].filter(Boolean)))]]);
    const nameOf = new Map(names.rows.map(r => [r.id, r] as const));
    return visible.map(g => ({
      id: g.id, subjectId: g.subjectId, subjectName: nameOf.get(g.subjectId)?.display_name ?? null, subjectEmail: nameOf.get(g.subjectId)?.email ?? null,
      role: g.role, branchId: g.scope.branchId, grantedBy: g.grantedBy, grantedByName: g.grantedBy ? nameOf.get(g.grantedBy)?.display_name ?? null : null,
      createdAt: g.createdAt, expiresAt: g.expiresAt, revokedAt: g.revokedAt, effective: c.ctx.effective.some(e => e.id === g.id),
    }));
  });

  app.post('/clans/:clanId/grants/:grantId/revoke', async (req, reply) => {
    const c = await clanRequest(req);
    const grantId = uuid.safeParse((req.params as any).grantId);
    const b = z.object({
      reason: z.string().max(500).optional(),
      /** Also revoke administrator grants this admin issued (and theirs, recursively), e.g. after misuse. */
      cascadeAdmins: z.boolean().default(false),
    }).parse(req.body ?? {});
    if (!grantId.success || !c.ctx.grants.some(g => g.id === grantId.data)) throw new HttpError(404, 'not_found');
    await db.tx(async q => {
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [c.clanId]);
      const fresh = await loadCtx(q, c.clanId);
      const target = fresh.grants.find(g => g.id === grantId.data)!;
      if (target.revokedAt) return; // idempotent
      const d = authorizeRevocation(fresh.grants, fresh.tree, c.acct.id, target, now());
      if (!d.allowed) throw new HttpError(403, 'forbidden', `Revocation denied: ${d.reason}`);
      const ids = new Set([target.id]);
      if (b.cascadeAdmins && target.role === 'CLAN_ADMIN') {
        for (let grew = true; grew;) {
          grew = false;
          for (const g of fresh.grants) {
            if (g.role === 'CLAN_ADMIN' && !g.revokedAt && g.grantedByGrantId && ids.has(g.grantedByGrantId) && !ids.has(g.id)) { ids.add(g.id); grew = true; }
          }
        }
      }
      // Evaluate the clan *after* revocation: at least one administrator must remain effective.
      const after = fresh.grants.map(g => (ids.has(g.id) ? { ...g, revokedAt: now() } : g));
      if (!effectiveGrants(after, fresh.tree, now()).some(g => g.role === 'CLAN_ADMIN')) {
        throw new HttpError(409, 'last_clan_admin', 'A clan must keep at least one administrator');
      }
      for (const id of ids) {
        const g = fresh.grants.find(x => x.id === id)!;
        await q.query('UPDATE grants SET revoked_at = $2, revoked_by = $3 WHERE id = $1 AND revoked_at IS NULL', [id, now(), c.acct.id]);
        await audit(q, c.clanId, c.acct.id, 'grant.revoke', 'grant', id, { role: g.role, subject: g.subjectId },
          { revoked: true, cascadeFrom: id === target.id ? null : target.id }, b.reason);
      }
    });
    return reply.status(204).send();
  });

  app.get('/clans/:clanId/audit', async (req) => {
    const c = await clanRequest(req);
    c.require('audit.read', null); // clan-wide only; audit rows are not branch-scoped yet
    const qs = z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }).parse(req.query);
    const r = await db.query(
      `SELECT id, actor_id AS "actorId", action, target_type AS "targetType", target_id AS "targetId", before, after, reason, at
       FROM audit_log WHERE clan_id = $1 AND ($2::bigint IS NULL OR id < $2) ORDER BY id DESC LIMIT $3`,
      [c.clanId, qs.before ?? null, qs.limit]);
    // node-postgres returns bigint as string, PGlite as number: normalise (ids stay far below 2^53).
    return r.rows.map((x: any) => ({ ...x, id: Number(x.id) }));
  });

  const kit: Kit = {
    db, now, storage: opts.storage ?? new MemoryStorage(), mailer: opts.mailer ?? outboxMailer(db),
    publicUrl: opts.publicUrl ?? 'http://localhost:5173', maxUploadBytes: opts.maxUploadBytes ?? 25 * 1024 * 1024,
    authenticate, loadCtx, clanRequest, visiblePerson, audit, VISIBLE, visParams, personDto,
  };
  app.decorate('fhKit', kit); // for background jobs (reminders) running in-process or via the jobs CLI
  await registerClaims(app, kit);
  await registerInvitations(app, kit);
  await registerMemorials(app, kit);
  await registerGraves(app, kit);
  await registerMedia(app, kit);
  await registerNotes(app, kit);
  await registerExport(app, kit);

  app.get('/healthz', async () => {
    await db.query('SELECT 1');
    return { ok: true };
  });
  return app;
}



