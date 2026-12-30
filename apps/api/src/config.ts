import { buildApp } from './app.js';
import { migrate, openPglite, openPostgres, type Db } from './db.js';
import { LocalStorage } from './storage.js';
import { s3Storage } from './storage-s3.js';

function required(env: NodeJS.ProcessEnv, name: string): string {
  const v = env[name];
  if (!v) throw new Error(`${name} is required`);
  return v;
}

/** A positive number from the environment; a typo (e.g. "25MB") fails at start instead of becoming NaN. */
function num(env: NodeJS.ProcessEnv, name: string, def: number, min = 0): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return def;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < min) throw new Error(`${name} must be a number >= ${min} (got "${raw}")`);
  return v;
}

function oneOf<T extends string>(env: NodeJS.ProcessEnv, name: string, values: readonly T[], def: T): T {
  const raw = env[name];
  if (raw === undefined || raw === '') return def;
  if (!values.includes(raw as T)) throw new Error(`${name} must be one of ${values.join(', ')} (got "${raw}")`);
  return raw as T;
}

/** Configuration from environment variables only (no secrets in code). See docs/deployment/README.md. */
export function readConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  if (production && !env.DATABASE_URL) throw new Error('DATABASE_URL is required in production');
  if (production && !env.PUBLIC_URL) throw new Error('PUBLIC_URL is required in production');
  if (production && !env.PUBLIC_URL!.startsWith('https://')) throw new Error('PUBLIC_URL must be an https:// URL in production (session cookies are Secure)');
  if (production && !env.FH_SECRET_KEY) throw new Error('FH_SECRET_KEY (32 random bytes, base64) is required in production');
  if (env.FH_SECRET_KEY && Buffer.from(env.FH_SECRET_KEY, 'base64').length !== 32) throw new Error('FH_SECRET_KEY must decode to exactly 32 bytes');
  return {
    secretKey: env.FH_SECRET_KEY,
    rateLimitStore: oneOf(env, 'RATE_LIMIT_STORE', ['database', 'memory'] as const, 'database'),
    production,
    databaseUrl: env.DATABASE_URL,
    pgliteDir: env.PGLITE_DIR ?? './.pglite-data',
    uploadDir: env.UPLOAD_DIR ?? './uploads',
    publicUrl: env.PUBLIC_URL ?? 'http://localhost:5173',
    port: num(env, 'PORT', 3000, 1),
    host: env.HOST ?? '127.0.0.1',
    maxUploadBytes: num(env, 'MAX_UPLOAD_MB', 25, 1) * 1024 * 1024,
    defaultClanQuotaBytes: num(env, 'MAX_CLAN_STORAGE_MB', 5120, 1) * 1024 * 1024,
    mediaRetentionDays: num(env, 'MEDIA_RETENTION_DAYS', 30, 0),
    deletionCoolingDays: num(env, 'DELETION_COOLING_DAYS', 7, 0),
    storage: oneOf(env, 'STORAGE', ['local', 's3'] as const, 'local'),
    s3: env.STORAGE === 's3' ? {
      bucket: required(env, 'S3_BUCKET'), region: env.S3_REGION ?? 'us-east-1', endpoint: env.S3_ENDPOINT,
      forcePathStyle: env.S3_FORCE_PATH_STYLE ? env.S3_FORCE_PATH_STYLE === '1' : undefined, prefix: env.S3_PREFIX,
      // Credentials may also come from the platform (instance role, AWS_* variables).
      accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    } : undefined,
    trustProxy: env.TRUST_PROXY === '1',
    /** Built web client to serve at "/" (optional; a reverse proxy may serve it instead). */
    webDir: env.WEB_DIR,
  };
}

/** Non-secret view of the configuration for logs and `jobs.js check-config`. */
export function configSummary(cfg: ReturnType<typeof readConfig>) {
  return {
    production: cfg.production, publicUrl: cfg.publicUrl, database: cfg.databaseUrl ? 'postgres' : 'pglite',
    storage: cfg.storage, ...(cfg.s3 ? { s3Bucket: cfg.s3.bucket, s3Endpoint: cfg.s3.endpoint ?? 'AWS default' } : { uploadDir: cfg.uploadDir }),
    secretKey: cfg.secretKey ? 'set' : 'development key', rateLimitStore: cfg.rateLimitStore, trustProxy: cfg.trustProxy,
    maxUploadMB: cfg.maxUploadBytes / 1048576, clanQuotaMB: cfg.defaultClanQuotaBytes / 1048576,
    mediaRetentionDays: cfg.mediaRetentionDays, deletionCoolingDays: cfg.deletionCoolingDays, webDir: cfg.webDir ?? null,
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
  const storage = cfg.storage === 's3' ? await s3Storage(cfg.s3!) : new LocalStorage(cfg.uploadDir);
  const app = await buildApp({ db, storage, defaultClanQuotaBytes: cfg.defaultClanQuotaBytes, mediaRetentionDays: cfg.mediaRetentionDays,
    deletionCoolingDays: cfg.deletionCoolingDays, publicUrl: cfg.publicUrl, maxUploadBytes: cfg.maxUploadBytes,
    logger: cfg.production, trustProxy: cfg.trustProxy, secureCookies: cfg.publicUrl.startsWith('https://'), webDir: cfg.webDir,
    secretKey: cfg.secretKey, rateLimitStore: cfg.rateLimitStore });
  return { app, db, cfg };
}
