import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { migrate, openPglite, openPostgres, type Db } from '../src/db.js';

export interface Harness {
  db: Db; app: FastifyInstance;
  call(token: string | null, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<{ status: number; json: any }>;
  user(name: string, opts?: { verify?: boolean }): Promise<{ token: string; id: string; email: string }>;
  close(): Promise<void>;
}

/** A real 2x2 PNG (uploads are decoded, so magic bytes alone are rejected). */
export const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWOo0pOt0pNlgFAAFw4DFQPTcrAAAAAASUVORK5CYII=', 'base64');

const RUN = Math.random().toString(36).slice(2, 8);

export async function harness(): Promise<Harness> {
  // TEST_DATABASE_URL runs the suite against real PostgreSQL (CI); otherwise in-memory PGlite.
  const url = process.env.TEST_DATABASE_URL;
  const db = url ? await openPostgres(url) : await openPglite();
  await migrate(db);
  const app = await buildApp({ db, authRateLimit: { max: 100000, timeWindow: '1 minute' } });
  const call: Harness['call'] = async (token, method, url, body) => {
    const res = await app.inject({
      method, url, payload: body as any,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    let json: any = null;
    try { json = res.body ? JSON.parse(res.body) : null; } catch { json = res.body; }
    return { status: res.statusCode, json };
  };
  const user: Harness['user'] = async (name, opts = {}) => {
    // Unique per run (suites may share one PostgreSQL database) and lower-case like the API stores it.
    const email = `${name}.${RUN}@example.test`.toLowerCase();
    const r = await call(null, 'POST', '/auth/register', { email, password: 'correct horse battery', displayName: name, session: 'bearer' });
    if (r.status !== 201) throw new Error('register failed ' + JSON.stringify(r));
    if (opts.verify !== false) {
      // Complete the real verification flow using the queued email.
      const m = await db.query<any>("SELECT body FROM outbox WHERE recipient=$1 AND subject LIKE 'Xác nhận email%' ORDER BY id DESC LIMIT 1", [email]);
      const vt = m.rows[0].body.match(/#\/verify\/([A-Za-z0-9_-]+)/)[1];
      const v = await call(null, 'POST', '/auth/verify-email', { token: vt });
      if (v.status !== 204) throw new Error('verify failed ' + JSON.stringify(v));
    }
    return { token: r.json.token, id: r.json.accountId, email };
  };
  return { db, app, call, user, close: async () => { await app.close(); await db.close(); } };
}

