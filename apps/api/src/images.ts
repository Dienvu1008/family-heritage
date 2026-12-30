/**
 * Image derivatives with sharp (libvips). Photos from phones often embed GPS coordinates and device
 * data in EXIF/XMP. Viewers receive a re-encoded "display" copy without any metadata and a thumbnail;
 * the untouched original is kept for the archive and served only to its owner and editors.
 *
 * Decompression-bomb protection: images above MAX_PIXELS are rejected before decoding.
 */
import sharp, { type Metadata } from 'sharp';

export const MAX_PIXELS = 100_000_000; // ~10000 x 10000
const DISPLAY_MAX = 2560;
const THUMB_MAX = 320;

export interface Derivatives { display: Buffer; displayMime: string; thumb: Buffer; width: number; height: number; hadMetadata: boolean }

export class ImageRejectedError extends Error {
  constructor(message: string) { super(message); this.name = 'ImageRejectedError'; }
}

/** Formats we decode and re-encode. HEIC is not decodable by the bundled libvips (licensing). */
export const DERIVABLE = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export async function makeDerivatives(input: Buffer, mime: string): Promise<Derivatives | null> {
  if (!DERIVABLE.has(mime)) return null;
  let meta: Metadata;
  try { meta = await sharp(input, { limitInputPixels: MAX_PIXELS }).metadata(); }
  catch { throw new ImageRejectedError('image could not be decoded'); }
  if (!meta.width || !meta.height) throw new ImageRejectedError('image has no dimensions');
  if (meta.width * meta.height > MAX_PIXELS) throw new ImageRejectedError('image too large');
  const hadMetadata = !!(meta.exif || meta.xmp || meta.iptc || meta.icc && meta.format !== 'png');
  // .rotate() applies EXIF orientation; sharp drops all metadata unless asked to keep it.
  const base = () => sharp(input, { limitInputPixels: MAX_PIXELS, animated: false }).rotate();
  const display = mime === 'image/png'
    ? await base().resize({ width: DISPLAY_MAX, height: DISPLAY_MAX, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
    : await base().resize({ width: DISPLAY_MAX, height: DISPLAY_MAX, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85, mozjpeg: true }).toBuffer();
  const thumb = await base().resize({ width: THUMB_MAX, height: THUMB_MAX, fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toBuffer();
  const out = await sharp(display).metadata();
  return { display, displayMime: mime === 'image/png' ? 'image/png' : 'image/jpeg', thumb, width: out.width ?? 0, height: out.height ?? 0, hadMetadata };
}
