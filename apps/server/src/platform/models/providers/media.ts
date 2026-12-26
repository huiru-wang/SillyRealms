import {validateMedia} from '../../../infra/files/validate.js';
import { z } from 'zod';
import { AppError } from '../errors.js';

export const mediaLimit = 64 * 1024 * 1024;
// Account for Base64 expansion and bounded JSON metadata before decoding.
export const imageJsonLimit = 4 * Math.ceil(mediaLimit / 3) + 1024 * 1024;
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
  responseLimit = mediaLimit,
) {
  return readBody(
    await io.fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: io.signal,
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }), responseLimit,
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
  try{validateMedia(bytes,mimeType);}catch{return invalidOutput();}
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

