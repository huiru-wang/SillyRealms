import { AppError } from '../../../../platform/errors.js';

import { maxAudioBytes } from '../../speech.js';
// Hex JSON may contain a complete 32 MiB recording.
const maxWireBytes = maxAudioBytes * 2 + 1024 * 1024;
export const invalidAudio = () => new AppError('MODEL_OUTPUT_INVALID');

export async function post(url: string, headers: Record<string,string>, body: unknown, signal: AbortSignal) {
  const response = await fetch(url, {method: 'POST', redirect: 'error', signal,
    headers: {'Content-Type': 'application/json', ...headers}, body: JSON.stringify(body)});
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new AppError('PROVIDER_ERROR');
  }
  return response;
}
export async function* bytes(response: Response, limit = maxAudioBytes) {
  const reader = response.body!.getReader();
  let total = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) return;
      total += value.length;
      if (total > limit) throw invalidAudio();
      if (value.length) yield value;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
export async function jsonBody(response: Response): Promise<unknown> {
  const parts: Uint8Array[] = [];
  for await (const part of bytes(response, maxWireBytes)) parts.push(part);
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
/** SSE records can cross network chunks and may contain multiple data lines. */
export async function* events(response: Response) {
  const decoder = new TextDecoder();
  let pending = '';
  let data: string[] = [];
  for await (const part of bytes(response, maxWireBytes)) {
    pending += decoder.decode(part, {stream: true});
    let start = 0;
    for (let end = pending.indexOf('\n'); end >= 0; end = pending.indexOf('\n', start)) {
      const line = pending.slice(start, end).replace(/\r$/, '');
      start = end + 1;
      if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      if (!line && data.length) {
        yield data.join('\n');
        data = [];
      }
    }
    pending = pending.slice(start);
  }
  if (pending.trim() || data.length) throw new AppError('MODEL_OUTPUT_INCOMPLETE');
}
export function decodeAudio(value: string, encoding: 'hex' | 'base64') {
  const valid = encoding === 'hex' ? value.length % 2 === 0 && /^[0-9a-f]+$/i.test(value)
    : value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value);
  if (!valid) throw invalidAudio();
  return Buffer.from(value, encoding);
}
