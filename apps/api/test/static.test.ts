import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { migrate, openPglite, type Db } from '../src/db.js';

describe('web client static files', () => {
  let db: Db; let app: FastifyInstance;
  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fh-web-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<div id="root"></div><script src="/assets/index-abc123.js"></script>');
    writeFileSync(join(dir, 'sw.js'), '// sw');
    writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log(1)');
    db = await openPglite();
    await migrate(db);
    app = await buildApp({ db, webDir: dir, rateLimitStore: 'memory' });
  });
  afterAll(async () => { await app.close(); await db.close(); });

  it('caches hashed bundles for a year and revalidates the shell and service worker', async () => {
    const asset = await app.inject({ url: '/assets/index-abc123.js' });
    expect(asset.statusCode, asset.body).toBe(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    for (const url of ['/', '/sw.js']) {
      const r = await app.inject({ url });
      expect(r.statusCode).toBe(200);
      expect(r.headers['cache-control']).toBe('no-cache');
    }
  });
});
