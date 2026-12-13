import { crc32 } from 'node:zlib';
import { z } from 'zod';
import { AppError } from '../../../platform/errors.js';

export const mediaLimit = 64 * 1024 * 1024;
export const assetRef = z.strictObject({ kind: z.literal('worldAsset'), uri: z.string().min(1) });
export type Media = { bytes: Uint8Array; mimeType: string };
export type ResolveRef = (ref: z.infer<typeof assetRef>, signal: AbortSignal) => Promise<Media>;
export type Transport = { openSocket?: (url: URL) => import('undici').WebSocket; fetch: typeof fetch; apiKey: string; signal: AbortSignal };

export function invalidOutput(): never {
  throw new AppError('MODEL_OUTPUT_INVALID');
}

export async function readBody(response: Response, limit = mediaLimit): Promise<Buffer> {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new AppError('PROVIDER_ERROR');
  }
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body.cancel();
    return invalidOutput();
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        return invalidOutput();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

export async function postJson(
  io: Transport,
  url: string,
  body: unknown,
  headers = { authorization: 'Bearer ' + io.apiKey } as Record<string, string>,
) {
  return readBody(
    await io.fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: io.signal,
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

export function decode64(encoded: unknown): Buffer {
  if (
    typeof encoded !== 'string' ||
    !encoded.length ||
    encoded.length > Math.ceil(mediaLimit / 3) * 4 ||
    encoded.length % 4 !== 0 ||
    /[^A-Za-z0-9+/=]/.test(encoded)
  )
    return invalidOutput();
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) return invalidOutput();
  return bytes;
}

export function checkedMedia(bytes: Uint8Array, mimeType: string): Media {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!b.length || b.length > mediaLimit) return invalidOutput();
  const riff = b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.readUInt32LE(4) + 8 === b.length;
  let matches = false;
  switch (mimeType) {
    case 'image/png':
      matches = completePng(b);
      break;
    case 'image/jpeg':
      matches = b[0] === 255 && b[1] === 216 && b[2] === 255 && b.readUInt16BE(b.length - 2) === 0xffd9;
      break;
    case 'image/webp':
      matches = riff && b.toString('ascii', 8, 12) === 'WEBP';
      break;
    case 'audio/wav':
      matches = riff && b.toString('ascii', 8, 12) === 'WAVE' && b.length > 44;
      break;
    case 'audio/mpeg':
      matches = completeMp3(b);
  }
  if (!matches) return invalidOutput();
  return { bytes, mimeType };
}

export function checkReference(media: Media, accepted: readonly string[], byteLimit = mediaLimit): Media {
  if (!accepted.includes(media.mimeType) || media.bytes.length > byteLimit)
    throw new AppError('INVALID_REQUEST', '参考资源格式或大小无效');
  try {
    return checkedMedia(media.bytes, media.mimeType);
  } catch {
    throw new AppError('INVALID_REQUEST', '参考资源内容与媒体格式不符');
  }
}

function completePng(bytes: Buffer): boolean {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
    bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') return false;
  let pixels = false;
  for (let start = 8; start + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(start);
    const end = start + 8 + size;
    if (end + 4 > bytes.length || crc32(bytes.subarray(start + 4, end)) !== bytes.readUInt32BE(end)) return false;
    const type = bytes.toString('ascii', start + 4, start + 8);
    if (type === 'IEND') return pixels && !size && end + 4 === bytes.length;
    if (type === 'IDAT' && size > 0) pixels = true;
    start = end + 4;
  }
  return false;
}

// Walk Layer III frames so a partial final frame cannot be delivered as finished speech.
function completeMp3(bytes: Buffer): boolean {
  let offset = 0;
  if (bytes.toString('ascii', 0, 3) === 'ID3' && bytes.length >= 10) {
    const tag = bytes.subarray(6, 10);
    if (tag.some((n) => n > 127)) return false;
    offset = 10 + tag.reduce((size, n) => size * 128 + n, 0) + (bytes[5]! & 16 ? 10 : 0);
  }
  let frames = 0;
  while (offset + 4 <= bytes.length) {
    if (frames && offset + 128 === bytes.length && bytes.toString('ascii', offset, offset + 3) === 'TAG') return true;
    const header = bytes.readUInt32BE(offset);
    const version = (header >>> 19) & 3,
      layer = (header >>> 17) & 3;
    if (header >>> 21 !== 2047 || version === 1 || layer !== 1) return false;
    const rates =
      version === 3
        ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
        : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
    const bitrate = rates[(header >>> 12) & 15],
      rate = [44100, 48000, 32000][(header >>> 10) & 3];
    if (!bitrate || !rate) return false;
    const sampleRate = rate / (version === 3 ? 1 : version === 2 ? 2 : 4);
    offset += Math.floor(((version === 3 ? 144000 : 72000) * bitrate) / sampleRate) + ((header >>> 9) & 1);
    frames++;
  }
  return frames > 0 && offset === bytes.length;
}
