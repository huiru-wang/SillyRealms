import { z } from 'zod';
import { checkedMedia, decode64, invalidOutput, imageJsonLimit, postJson, type Transport } from '../media.js';
import { invalid, type Reference } from './definition.js';
import { checkOverlayPixels } from './image-overlay.js';

export function dataUrl(ref: Reference) {
  return 'data:' + ref.image.mimeType + ';base64,' + ref.image.data;
}

export async function requestImage<T>(
  io: Transport,
  url: string,
  body: unknown,
  schema: z.ZodType<T>,
  headers?: Record<string, string>,
): Promise<T> {
  const raw = await postJson(io, url, body, headers, imageJsonLimit);
  try {
    return schema.parse(JSON.parse(raw.toString('utf8')));
  } catch {
    return invalidOutput();
  }
}

export function imageData(data: string, mime?: string) {
  const bytes = decode64(data);
  return checkedMedia(bytes, mime ?? (bytes[0] === 255 ? 'image/jpeg' : 'image/png'));
}

// JPEG EXIF stores orientation in the first TIFF directory. The server applies
// the rotation before aligning an edit overlay, so compare the oriented width.
function swapsAxes(exif: Buffer) {
  if (exif.length < 8) return false;
  const order = exif.toString('ascii', 0, 2);
  if (order !== 'II' && order !== 'MM') return false;
  const word = (i: number) => (order === 'II' ? exif.readUInt16LE(i) : exif.readUInt16BE(i));
  const start = order === 'II' ? exif.readUInt32LE(4) : exif.readUInt32BE(4);
  if (word(2) !== 42 || start + 2 > exif.length) return false;
  const end = Math.min(exif.length, start + 2 + 12 * word(start));
  for (let i = start + 2; i + 12 <= end; i += 12) {
    if (word(i) === 0x112 && word(i + 2) === 3) return word(i + 8) >= 5 && word(i + 8) <= 8;
  }
  return false;
}

export function dimensions(ref: Reference) {
  const b = Buffer.from(ref.image.data, 'base64');
  if (ref.image.mimeType === 'image/png' && b.length >= 26)
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (ref.image.mimeType === 'image/webp' && b.length >= 30) {
    switch (b.toString('ascii', 12, 16)) {
      case 'VP8X':
        return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
      case 'VP8 ':
        return { width: b.readUInt16LE(26) & 16383, height: b.readUInt16LE(28) & 16383 };
      case 'VP8L':
        return { width: (b.readUInt16LE(21) & 16383) + 1, height: ((b.readUInt32LE(21) >>> 14) & 16383) + 1 };
    }
  }
  if (ref.image.mimeType === 'image/jpeg') {
    let rotated = false;
    for (let i = 2; i + 9 < b.length && b[i] === 255; ) {
      const marker = b[i + 1]!;
      if (marker === 255) {
        i++;
        continue;
      }
      if (marker === 218) break;
      const end = i + 2 + b.readUInt16BE(i + 2);
      if (marker === 225 && b.toString('latin1', i + 4, i + 10) === 'Exif\0\0')
        rotated = swapsAxes(b.subarray(i + 10, end));
      if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker)) {
        const w = b.readUInt16BE(i + 7),
          h = b.readUInt16BE(i + 5);
        return rotated ? { width: h, height: w } : { width: w, height: h };
      }
      i = end;
    }
  }
  return invalid('无法读取参考图尺寸');
}

export function overlay(source: Reference | undefined, layer: Reference, alpha: boolean) {
  if (source?.role !== 'source' || layer.image.mimeType !== 'image/png')
    return invalid('需要首张 source 和 PNG 指示图');
  const base = dimensions(source),
    top = dimensions(layer);
  if (!base.width || !base.height || base.width !== top.width || base.height !== top.height)
    invalid('指示图需与原图同尺寸');
  const png = Buffer.from(layer.image.data, 'base64');
  checkOverlayPixels(png, alpha);
}
