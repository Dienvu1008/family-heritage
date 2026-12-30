import { buildApp } from './app.js';
import { migrate, openPglite, openPostgres, type Db } from './db.js';
import { LocalStorage } from './storage.js';

/** Configuration from environment variables only (no secrets in code). See docs/deployment/README.md. */
export function readConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  if (production && !env.DATABASE_URL) throw new Error('DATABASE_URL is required in production');
  if (production && !env.PUBLIC_URL) throw new Error('PUBLIC_URL is required in production');
  return {
    production,
    databaseUrl: env.DATABASE_URL,
    pgliteDir: env.PGLITE_DIR ?? './.pglite-data',
    uploadDir: env.UPLOAD_DIR ?? './uploads',
    publicUrl: env.PUBLIC_URL ?? 'http://localhost:5173',
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? '127.0.0.1',
    maxUploadBytes: Number(env.MAX_UPLOAD_MB ?? 25) * 1024 * 1024,
    trustProxy: env.TRUST_PROXY === '1',
    /** Built web client to serve at "/" (optional; a reverse proxy may serve it instead). */
    webDir: env.WEB_DIR,
  };
}

export async function openDb(cfg: ReturnType<typeof readConfig>): Promise<Db> {
  if (cfg.databaseUrl) return openPostgres(cfg.databaseUrl);
  console.warn('DATABASE_URL not set: using embedded PGlite at', cfg.pgliteDir, '(development only).');
  return openPglite(cfg.pgliteDir);
}

export async function start(cfg = readConfig()) {
  const db = await openDb(cfg);
  const applied = await migrate(db);
  if (applied.length) console.log('Applied migrations:', applied.join(', '));
  const app = await buildApp({ db, storage: new LocalStorage(cfg.uploadDir), publicUrl: cfg.publicUrl, maxUploadBytes: cfg.maxUploadBytes,
    logger: cfg.production, trustProxy: cfg.trustProxy, secureCookies: cfg.publicUrl.startsWith('https://'), webDir: cfg.webDir });
  return { app, db, cfg };
}
