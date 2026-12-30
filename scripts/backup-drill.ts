/**
 * Backup / restore drill (run in CI against PostgreSQL; see docs/operations/backup-restore.md).
 *
 * 1. Seed a database through the real API (accounts, clan, persons, claims, audit, grants).
 * 2. Fingerprint every table (row count + md5 of ordered rows).
 * 3. pg_dump (custom format) -> restore into a fresh database with pg_restore.
 * 4. Verify fingerprints match, integrity triggers still work, and the app runs on the restored copy.
 *
 * Env: DRILL_SOURCE_URL, DRILL_ADMIN_URL (a DB used to create the restore DB),
 *      DRILL_PG_CONTAINER (optional: run pg_dump/pg_restore inside this docker container, matching server version).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../apps/api/src/app.js';
import { migrate, openPostgres, type Db } from '../apps/api/src/db.js';
import { LocalStorage } from '../apps/api/src/storage.js';
import { verifyMedia } from '../apps/api/src/lifecycle.js';
import { cpSync } from 'node:fs';

const src = process.env.DRILL_SOURCE_URL!, admin = process.env.DRILL_ADMIN_URL!;
if (!src || !admin) throw new Error('DRILL_SOURCE_URL and DRILL_ADMIN_URL are required');
const container = process.env.DRILL_PG_CONTAINER;
const restoreName = `fh_restore_${Date.now()}`;
const restoreUrl = (() => { const u = new URL(src); u.pathname = '/' + restoreName; return u.toString(); })();

function pgTool(tool: 'pg_dump' | 'pg_restore', args: string[], input?: Buffer): Buffer {
  if (container) return execFileSync('docker', ['exec', '-i', container, tool, ...args], { input, maxBuffer: 1 << 30 });
  return execFileSync(tool, args, { input, maxBuffer: 1 << 30 });
}

async function fingerprint(db: Db) {
  const tables = (await db.query<{ t: string }>("SELECT tablename AS t FROM pg_tables WHERE schemaname='public' ORDER BY 1")).rows.map(r => r.t);
  const out: Record<string, string> = {};
  for (const t of tables) {
    const r = await db.query<any>(`SELECT count(*)::int AS n, md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM "${t}" x`);
    out[t] = `${r.rows[0].n}:${r.rows[0].h}`;
  }
  return out;
}

const t0 = Date.now();
const db = await openPostgres(src);
await migrate(db);
const work = mkdtempSync(join(tmpdir(), 'fh-drill-media-'));
const liveUploads = join(work, 'live'), backupUploads = join(work, 'backup'), restoredUploads = join(work, 'restored');
const app = await buildApp({ db, storage: new LocalStorage(liveUploads), authRateLimit: { max: 1000, timeWindow: '1 minute' } });
const call = async (token: string | null, method: string, url: string, payload?: unknown) => {
  const r = await app.inject({ method: method as any, url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return JSON.parse(r.body || 'null');
};
const email = `drill.${Date.now()}@example.test`;
const reg = await call(null, 'POST', '/auth/register', { email, password: 'drill password 123', displayName: 'Drill', session: 'bearer' });
const clan = await call(reg.token, 'POST', '/clans', { name: 'Họ Kiểm Thử Sao Lưu' });
const p = await call(reg.token, 'POST', `/clans/${clan.id}/persons`, { fullName: 'Cụ Tổ Sao Lưu' });
await call(reg.token, 'POST', `/clans/${clan.id}/persons/${p.id}/claims`, {
  field: 'DEATH_DATE', value: { date: { calendar: 'LUNAR', year: 1900, month: 1, day: 15 } }, approveReason: 'drill',
});
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWOo0pOt0pNlgFAAFw4DFQPTcrAAAAAASUVORK5CYII=', 'base64');
const up = await app.inject({ method: 'POST', url: `/clans/${clan.id}/media?filename=drill.png`, payload: png, headers: { authorization: `Bearer ${reg.token}`, 'content-type': 'application/octet-stream' } });
if (up.statusCode !== 201) throw new Error('media upload failed ' + up.body);
await app.close();
const before = await fingerprint(db);
// Media backup: copy of the upload directory (bucket replication / versioning for S3, see docs).
cpSync(liveUploads, backupUploads, { recursive: true });
await db.close();

const dir = mkdtempSync(join(tmpdir(), 'fh-drill-'));
const dumpFile = join(dir, 'backup.dump');
const dbName = new URL(src).pathname.slice(1);
const user = decodeURIComponent(new URL(src).username);
const dump = container ? pgTool('pg_dump', ['-U', user, '-Fc', dbName]) : pgTool('pg_dump', ['-Fc', '-d', src]);
writeFileSync(dumpFile, dump);
console.log(`Dump: ${dump.length} bytes in ${Date.now() - t0} ms`);

const adminDb = await openPostgres(admin);
await adminDb.query(`CREATE DATABASE ${restoreName}`);
await adminDb.close();
const t1 = Date.now();
if (container) pgTool('pg_restore', ['-U', user, '-d', restoreName, '--no-owner', '--exit-on-error'], readFileSync(dumpFile));
else pgTool('pg_restore', ['-d', restoreUrl, '--no-owner', '--exit-on-error', dumpFile]);
const restoreMs = Date.now() - t1;

const restored = await openPostgres(restoreUrl);
const after = await fingerprint(restored);
const diff = Object.keys({ ...before, ...after }).filter(k => before[k] !== after[k]);
if (diff.length) throw new Error(`Restore mismatch in tables: ${diff.join(', ')}`);

// Integrity rules survive restore.
let blocked = false;
try { await restored.query("UPDATE audit_log SET action='tampered'"); } catch { blocked = true; }
if (!blocked) throw new Error('audit_log append-only trigger missing after restore');

// The application works on the restored database (no pending migrations, login succeeds).
if ((await migrate(restored)).length) throw new Error('restored database had pending migrations');
cpSync(backupUploads, restoredUploads, { recursive: true });
// Only this drill's clan: in CI the database is shared with test suites that use in-memory storage.
const media = await verifyMedia(restored, new LocalStorage(restoredUploads), clan.id);
if (media.checked < 1 || media.missing.length || media.corrupt.length) throw new Error('media verification failed ' + JSON.stringify(media));
// High auth limit: in CI the restored copy carries rate-limit counters from the test suites' logins.
const app2 = await buildApp({ db: restored, storage: new LocalStorage(restoredUploads), authRateLimit: { max: 1000, timeWindow: '1 minute' } });
const login = await app2.inject({ method: 'POST', url: '/auth/login', payload: { email, password: 'drill password 123', session: 'bearer' } });
if (login.statusCode !== 200) throw new Error(`login failed on restored database: ${login.statusCode} ${login.body}`);
const token = JSON.parse(login.body).token;
const facts = JSON.parse((await app2.inject({ method: 'GET', url: `/clans/${clan.id}/persons/${p.id}/facts`, headers: { authorization: `Bearer ${token}` } })).body);
if (facts.DEATH_DATE?.official?.value?.date?.day !== 15) throw new Error('official fact missing after restore');
await app2.close();
await restored.close();
console.log(`Backup/restore drill passed: ${Object.keys(before).length} tables identical, ${media.checked} media object(s) verified, restore took ${restoreMs} ms.`);
