import type { Db } from './db.js';

/**
 * Rate-limit store for @fastify/rate-limit backed by the application's PostgreSQL database, so limits
 * hold across several API instances without extra infrastructure (ADR 0009). One atomic upsert per
 * counted request on an UNLOGGED table (no WAL; counters may reset after a database crash, which is
 * acceptable for rate limiting). Expired rows are pruned opportunistically.
 *
 * Failure policy: if the database is unreachable the request is allowed (fail open) because the
 * request would fail on its own data access anyway; auth endpoints keep their scrypt cost.
 */
export function pgRateLimitStore(db: Db): new (params?: object) => object {
  let lastPrune = 0;
  class PgStore {
    constructor(public params: { routeInfo?: { method?: string | string[]; url?: string } } = {}) {}
    prefix() {
      const r = this.params.routeInfo;
      return r?.url ? `${Array.isArray(r.method) ? r.method.join(',') : r.method}:${r.url}|` : 'global|';
    }
    incr(key: string, cb: (err: Error | null, res?: { current: number; ttl: number }) => void, timeWindow: number) {
      const k = this.prefix() + key;
      db.query<{ count: number; ttl: number }>(
        `INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, 1, now() + ($2 || ' milliseconds')::interval)
         ON CONFLICT (key) DO UPDATE SET
           count = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.count + 1 END,
           reset_at = CASE WHEN rate_limits.reset_at <= now() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
         RETURNING count, GREATEST(0, (EXTRACT(EPOCH FROM (reset_at - now())) * 1000))::int AS ttl`, [k, String(timeWindow)])
        .then(r => {
          cb(null, { current: Number(r.rows[0]!.count), ttl: Number(r.rows[0]!.ttl) });
          if (Date.now() - lastPrune > 60_000) {
            lastPrune = Date.now();
            db.query('DELETE FROM rate_limits WHERE reset_at < now() - interval \'1 minute\'').catch(() => undefined);
          }
        })
        .catch(() => cb(null, { current: 0, ttl: timeWindow }));
    }
    child(routeParams: { routeInfo?: { method?: string | string[]; url?: string } }) {
      return new PgStore(routeParams);
    }
  }
  return PgStore;
}
