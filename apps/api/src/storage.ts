import { access, constants, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * Object storage boundary: LocalStorage (single node / development), S3-compatible (storage-s3.ts),
 * MemoryStorage (tests). Keys are server-generated; authorization happens in the API before any read.
 */
export interface Storage {
  put(data: Buffer, opts?: { contentType?: string; suffix?: string }): Promise<string>;
  /** Throws Error('not found') for a missing object. */
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  /** Throws if the storage backend is unusable. */
  health(): Promise<void>;
}

export class MemoryStorage implements Storage {
  private m = new Map<string, Buffer>();
  async put(data: Buffer, opts?: { suffix?: string }) { const k = randomUUID() + (opts?.suffix ?? ''); this.m.set(k, Buffer.from(data)); return k; }
  async get(key: string) { const b = this.m.get(key); if (!b) throw new Error('not found'); return b; }
  async delete(key: string) { this.m.delete(key); }
  async health() {}
  get size() { return this.m.size; }
}

/** Local filesystem storage. Keys are server-generated UUIDs; user input never reaches the path. */
export class LocalStorage implements Storage {
  private root: string;
  constructor(root: string) { this.root = resolve(root); }
  private path(key: string) {
    if (!/^[0-9a-f-]{36}(\.[a-z]+)?$/.test(key)) throw new Error('invalid key');
    const p = resolve(join(this.root, key.slice(0, 2), key));
    if (!p.startsWith(this.root + sep)) throw new Error('invalid key');
    return p;
  }
  async put(data: Buffer, opts?: { suffix?: string }) {
    const key = randomUUID() + (opts?.suffix ?? '');
    const p = this.path(key);
    await mkdir(resolve(p, '..'), { recursive: true });
    await writeFile(p, data, { flag: 'wx' });
    return key;
  }
  async get(key: string) {
    try { return await readFile(this.path(key)); }
    catch (e: any) { if (e?.code === 'ENOENT') throw new Error('not found'); throw e; }
  }
  async delete(key: string) { await unlink(this.path(key)).catch((e: any) => { if (e?.code !== 'ENOENT') throw e; }); }
  async health() { await mkdir(this.root, { recursive: true }); await access(this.root, constants.W_OK); }
}

export type MediaKind = 'IMAGE' | 'DOCUMENT' | 'AUDIO' | 'VIDEO';

/**
 * Detect type from magic bytes; the client-declared type is ignored.
 * Allow-list only. SVG/HTML/scripts are rejected because they can carry active content.
 */
export function sniff(b: Buffer): { mime: string; kind: MediaKind; ext: string } | null {
  const at = (off: number, ...bytes: number[]) => bytes.every((x, i) => b[off + i] === x);
  const ascii = (off: number, s: string) => b.subarray(off, off + s.length).toString('latin1') === s;
  if (b.length < 12) return null;
  if (at(0, 0xff, 0xd8, 0xff)) return { mime: 'image/jpeg', kind: 'IMAGE', ext: 'jpg' };
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { mime: 'image/png', kind: 'IMAGE', ext: 'png' };
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return { mime: 'image/gif', kind: 'IMAGE', ext: 'gif' };
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return { mime: 'image/webp', kind: 'IMAGE', ext: 'webp' };
  if (ascii(0, 'RIFF') && ascii(8, 'WAVE')) return { mime: 'audio/wav', kind: 'AUDIO', ext: 'wav' };
  if (ascii(0, '%PDF-')) return { mime: 'application/pdf', kind: 'DOCUMENT', ext: 'pdf' };
  if (ascii(0, 'OggS')) return { mime: 'audio/ogg', kind: 'AUDIO', ext: 'ogg' };
  if (ascii(0, 'ID3') || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0)) return { mime: 'audio/mpeg', kind: 'AUDIO', ext: 'mp3' };
  if (ascii(4, 'ftyp')) {
    const brand = b.subarray(8, 12).toString('latin1');
    if (brand.startsWith('M4A')) return { mime: 'audio/mp4', kind: 'AUDIO', ext: 'm4a' };
    if (/^(heic|heix|mif1)/.test(brand)) return { mime: 'image/heic', kind: 'IMAGE', ext: 'heic' };
    return { mime: 'video/mp4', kind: 'VIDEO', ext: 'mp4' };
  }
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return { mime: 'video/webm', kind: 'VIDEO', ext: 'webm' };
  return null;
}
