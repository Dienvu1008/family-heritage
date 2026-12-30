import { describe, expect, it } from 'vitest';
import { configSummary, readConfig } from '../src/config.js';

const KEY = Buffer.alloc(32, 7).toString('base64');
const prod = { NODE_ENV: 'production', DATABASE_URL: 'postgres://u:p@db/fh', PUBLIC_URL: 'https://giapha.example.vn', FH_SECRET_KEY: KEY };

describe('configuration', () => {
  it('uses documented defaults in development', () => {
    const c = readConfig({});
    expect(c).toMatchObject({ production: false, port: 3000, storage: 'local', rateLimitStore: 'database', mediaRetentionDays: 30, deletionCoolingDays: 7 });
    expect(c.maxUploadBytes).toBe(25 * 1048576);
  });

  it('requires database, https public URL and secret key in production', () => {
    expect(() => readConfig(prod)).not.toThrow();
    expect(() => readConfig({ ...prod, DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
    expect(() => readConfig({ ...prod, PUBLIC_URL: 'http://giapha.example.vn' })).toThrow(/https/);
    expect(() => readConfig({ ...prod, FH_SECRET_KEY: '' })).toThrow(/FH_SECRET_KEY/);
    expect(() => readConfig({ ...prod, FH_SECRET_KEY: 'c2hvcnQ=' })).toThrow(/32 bytes/);
  });

  it('rejects malformed numbers and unknown options instead of silently using NaN', () => {
    expect(() => readConfig({ MAX_UPLOAD_MB: '25MB' })).toThrow(/MAX_UPLOAD_MB/);
    expect(() => readConfig({ PORT: '0' })).toThrow(/PORT/);
    expect(() => readConfig({ MEDIA_RETENTION_DAYS: '-1' })).toThrow(/MEDIA_RETENTION_DAYS/);
    expect(() => readConfig({ STORAGE: 'ftp' })).toThrow(/STORAGE/);
    expect(() => readConfig({ RATE_LIMIT_STORE: 'redis' })).toThrow(/RATE_LIMIT_STORE/);
    expect(() => readConfig({ STORAGE: 's3' })).toThrow(/S3_BUCKET/);
  });

  it('summary never contains secrets', () => {
    const c = readConfig({ ...prod, STORAGE: 's3', S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'AKIAEXAMPLE', S3_SECRET_ACCESS_KEY: 'very-secret-value' });
    const text = JSON.stringify(configSummary(c));
    for (const secret of ['very-secret-value', 'AKIAEXAMPLE', KEY, 'u:p@']) expect(text).not.toContain(secret);
    expect(text).toContain('"secretKey":"set"');
  });
});
