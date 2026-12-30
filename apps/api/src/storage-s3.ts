/**
 * S3-compatible object storage (AWS S3, MinIO, Cloudflare R2, Backblaze B2, Wasabi, ...).
 * Objects are private: the bucket must not allow public reads. All downloads still go through the API,
 * which checks per-file authorization first (no presigned URLs are handed out, so access cannot outlive
 * a revocation). Object keys are server-generated UUIDs with an optional fixed prefix.
 */
import { randomUUID } from 'node:crypto';
import type { Storage } from './storage.js';

export interface S3Config {
  bucket: string;
  region: string;
  endpoint?: string;
  /** Path-style URLs (MinIO and most self-hosted servers). */
  forcePathStyle?: boolean;
  prefix?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

export class StorageUnavailableError extends Error {
  constructor(cause: unknown) { super('object storage unavailable'); this.name = 'StorageUnavailableError'; (this as any).cause = cause; }
}

export async function s3Storage(cfg: S3Config): Promise<Storage> {
  const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadBucketCommand } = await import('@aws-sdk/client-s3');
  const client = new S3Client({
    region: cfg.region,
    endpoint: cfg.endpoint,
    forcePathStyle: cfg.forcePathStyle ?? !!cfg.endpoint,
    credentials: cfg.accessKeyId && cfg.secretAccessKey ? { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey } : undefined,
  });
  const prefix = cfg.prefix ? cfg.prefix.replace(/\/*$/, '/') : '';
  const objectKey = (key: string) => {
    if (!/^[0-9a-f-]{36}(\.[a-z]+)?$/.test(key)) throw new Error('invalid key');
    return prefix + key;
  };
  const wrap = async <T>(fn: () => Promise<T>) => { try { return await fn(); } catch (e: any) { if (e?.name === 'NoSuchKey') throw new Error('not found'); throw new StorageUnavailableError(e); } };
  return {
    async put(data: Buffer, opts?: { contentType?: string; suffix?: string }) {
      const key = randomUUID() + (opts?.suffix ?? '');
      await wrap(() => client.send(new PutObjectCommand({
        Bucket: cfg.bucket, Key: objectKey(key), Body: data, ContentType: opts?.contentType ?? 'application/octet-stream',
        // Integrity check end to end.
        ChecksumAlgorithm: 'SHA256',
      })));
      return key;
    },
    async get(key: string) {
      return wrap(async () => {
        const r = await client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: objectKey(key) }));
        return Buffer.from(await r.Body!.transformToByteArray());
      });
    },
    async delete(key: string) {
      await wrap(() => client.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: objectKey(key) })));
    },
    async health() {
      await wrap(() => client.send(new HeadBucketCommand({ Bucket: cfg.bucket })));
    },
  };
}
