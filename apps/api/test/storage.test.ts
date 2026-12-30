// Phase 3: media derivatives and location metadata, quotas, storage failures, retention purge, S3 adapter.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { buildApp } from '../src/app.js';
import { MemoryStorage, type Storage } from '../src/storage.js';
import { purgeDeletedMedia, verifyMedia } from '../src/lifecycle.js';
import { s3Storage } from '../src/storage-s3.js';
import { harness, TINY_PNG, type Harness } from './harness.js';

let h: Harness;
beforeAll(async () => { h = await harness(); });
afterAll(async () => { await h?.close(); });

const auth = (t: string) => ({ authorization: `Bearer ${t}` });
async function setup(app = h.app, prefix = 'st') {
  const admin = await h.user(`${prefix}_admin`), viewer = await h.user(`${prefix}_viewer`);
  const clan = JSON.parse((await app.inject({ method: 'POST', url: '/clans', headers: auth(admin.token), payload: { name: 'Họ Ảnh' } })).body).id;
  await app.inject({ method: 'POST', url: `/clans/${clan}/grants`, headers: auth(admin.token), payload: { subjectEmail: viewer.email, role: 'VIEWER' } });
  const upload = (token: string, data: Buffer, q = '') => app.inject({ method: 'POST', url: `/clans/${clan}/media?filename=a.jpg${q}`, payload: data, headers: { ...auth(token), 'content-type': 'application/octet-stream' } });
  return { admin, viewer, clan, upload };
}

/** A JPEG carrying EXIF GPS coordinates, like a phone photo taken at a grave. */
async function photoWithGps() {
  return sharp({ create: { width: 64, height: 48, channels: 3, background: '#556b2f' } })
    .withExif({ IFD0: { Make: 'TestPhone', ImageDescription: 'Mộ cụ tổ' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '21/1 1/1 42/1', GPSLongitudeRef: 'E', GPSLongitude: '105/1 48/1 17/1' } })
    .jpeg().toBuffer();
}

describe('image derivatives and location privacy', () => {
  it('viewers get a metadata-free copy; the original with GPS is only for the uploader and editors', async () => {
    const s = await setup(h.app, 'gps');
    const jpg = await photoWithGps();
    expect((await sharp(jpg).metadata()).exif).toBeDefined();
    const up = await s.upload(s.admin.token, jpg);
    expect(up.statusCode, up.body).toBe(201);
    const m = JSON.parse(up.body);
    expect(m).toMatchObject({ kind: 'IMAGE', hadMetadata: true, width: 64, height: 48 });
    expect(m.thumbnailUrl).toContain('variant=thumb');

    const disp = await h.app.inject({ method: 'GET', url: m.contentUrl, headers: auth(s.viewer.token) });
    expect(disp.statusCode).toBe(200);
    const meta = await sharp(disp.rawPayload).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(disp.rawPayload.includes(Buffer.from('TestPhone'))).toBe(false);

    const thumb = await h.app.inject({ method: 'GET', url: m.thumbnailUrl, headers: auth(s.viewer.token) });
    expect(thumb.headers['content-type']).toBe('image/webp');
    expect((await sharp(thumb.rawPayload).metadata()).exif).toBeUndefined();

    expect((await h.app.inject({ method: 'GET', url: m.contentUrl + '?variant=original', headers: auth(s.viewer.token) })).statusCode).toBe(403);
    const orig = await h.app.inject({ method: 'GET', url: m.contentUrl + '?variant=original', headers: auth(s.admin.token) });
    expect(orig.rawPayload.equals(jpg)).toBe(true);
  });

  it('rejects files that only look like images', async () => {
    const s = await setup(h.app, 'fake');
    const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
    expect((await s.upload(s.admin.token, fake)).statusCode).toBe(415);
  });
});

describe('quotas and storage failures', () => {
  it('enforces the per-clan quota', async () => {
    const s = await setup(h.app, 'quota');
    await h.db.query('UPDATE clans SET storage_quota_bytes=$2 WHERE id=$1', [s.clan, TINY_PNG.length + 10]);
    expect((await s.upload(s.admin.token, TINY_PNG)).statusCode).toBe(201);
    const second = await s.upload(s.admin.token, TINY_PNG);
    expect(second.statusCode).toBe(413);
    expect(JSON.parse(second.body).error).toBe('storage_quota_exceeded');
  });

  it('storage outages return 503 and leave no orphaned objects', async () => {
    let failGet = false, failPut = false;
    const mem = new MemoryStorage();
    const flaky: Storage = {
      put: async (d, o) => { if (failPut) throw new Error('connection reset'); return mem.put(d, o); },
      get: async k => { if (failGet) throw new Error('timeout'); return mem.get(k); },
      delete: k => mem.delete(k), health: async () => { if (failGet) throw new Error('down'); },
    };
    const app = await buildApp({ db: h.db, storage: flaky, authRateLimit: { max: 100000, timeWindow: '1 minute' } });
    const s = await setup(app, 'flaky');
    const m = JSON.parse((await s.upload(s.admin.token, TINY_PNG)).body);
    const objects = mem.size;
    failPut = true;
    const r = await s.upload(s.admin.token, TINY_PNG);
    expect(r.statusCode).toBe(503);
    expect(JSON.parse(r.body).error).toBe('storage_unavailable');
    expect(mem.size).toBe(objects);
    failGet = true;
    expect((await app.inject({ method: 'GET', url: m.contentUrl, headers: auth(s.admin.token) })).statusCode).toBe(503);
    expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(503);
    await app.close();
  });
});

describe('retention purge and integrity verification', () => {
  it('soft-deleted media is purged from storage after retention; verify detects missing and corrupt objects', async () => {
    const mem = new MemoryStorage();
    const app = await buildApp({ db: h.db, storage: mem, authRateLimit: { max: 100000, timeWindow: '1 minute' } });
    const s = await setup(app, 'purge');
    const keep = JSON.parse((await s.upload(s.admin.token, TINY_PNG)).body);
    const gone = JSON.parse((await s.upload(s.admin.token, await photoWithGps())).body);
    expect((await app.inject({ method: 'DELETE', url: `/clans/${s.clan}/media/${gone.id}`, headers: auth(s.admin.token) })).statusCode).toBe(204);
    const before = mem.size;
    expect((await purgeDeletedMedia(h.db, mem, new Date(Date.now() - 86400_000), new Date())).purged).toBe(0); // still in retention
    expect((await purgeDeletedMedia(h.db, mem, new Date(Date.now() + 1000), new Date())).purged).toBeGreaterThanOrEqual(1);
    expect(mem.size).toBe(before - 3); // original, display, thumbnail
    const v = await verifyMedia(h.db, mem);
    expect(v.missing).not.toContain(keep.id);
    const row = (await h.db.query<any>('SELECT storage_key FROM media WHERE id=$1', [keep.id])).rows[0];
    await mem.delete(row.storage_key);
    expect((await verifyMedia(h.db, mem)).missing).toContain(keep.id);
    await app.close();
  });
});

describe.skipIf(!process.env.S3_TEST_ENDPOINT)('S3-compatible storage (MinIO in CI)', () => {
  it('round-trips objects and serves uploads through the API with authorization intact', async () => {
    const store = await s3Storage({
      bucket: process.env.S3_TEST_BUCKET ?? 'fh-test', region: 'us-east-1', endpoint: process.env.S3_TEST_ENDPOINT, forcePathStyle: true,
      prefix: `t-${Date.now()}`, accessKeyId: process.env.S3_TEST_ACCESS_KEY, secretAccessKey: process.env.S3_TEST_SECRET_KEY,
    });
    await store.health();
    const k = await store.put(Buffer.from('xin chào'), { contentType: 'text/plain' });
    expect((await store.get(k)).toString()).toBe('xin chào');
    await store.delete(k);
    await expect(store.get(k)).rejects.toThrow('not found');
    const app = await buildApp({ db: h.db, storage: store, authRateLimit: { max: 100000, timeWindow: '1 minute' } });
    const s = await setup(app, 's3');
    const m = JSON.parse((await s.upload(s.admin.token, await photoWithGps())).body);
    expect((await app.inject({ method: 'GET', url: m.contentUrl, headers: auth(s.viewer.token) })).statusCode).toBe(200);
    const outsider = await h.user('s3_out');
    expect((await app.inject({ method: 'GET', url: m.contentUrl, headers: auth(outsider.token) })).statusCode).toBe(404);
    expect((await verifyMedia(h.db, store)).missing).not.toContain(m.id);
    await app.close();
  });
});
