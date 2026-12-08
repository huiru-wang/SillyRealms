import { AppError } from '../../platform/errors.js';

import { maxAudioBytes } from './speech.js';

/** Require a complete Layer III frame after any ID3v2 tag before accepting upstream audio. */
function mp3FrameSize(data: Buffer) {
  const [first, second = 0, third = 0] = data;
  const version = second >> 3 & 3, rate = third >> 2 & 3, bitrate = third >> 4;
  if (first !== 255 || (second & 224) !== 224 || version === 1 || (second & 6) !== 2 || rate === 3 || !bitrate || bitrate === 15) {
    throw new AppError('MODEL_OUTPUT_INVALID');
  }
  const rates = version === 3 ? [32,40,48,56,64,80,96,112,128,160,192,224,256,320] : [8,16,24,32,40,48,56,64,80,96,112,128,144,160];
  const hz = [44100,48000,32000][rate]! / (version === 3 ? 1 : version === 2 ? 2 : 4);
  return Math.floor((version === 3 ? 144000 : 72000) * rates[bitrate - 1]! / hz) + (third >> 1 & 1);
}
function prefixSize(data: Buffer, format: string): number {
  if (format === 'pcm_s16le') return 2;
  if (format === 'wav') {
    if (data.length < 12) return 12;
    if (data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WAVE') throw new AppError('MODEL_OUTPUT_INVALID');
    // The MiMo adapter receives a complete RIFF/WAVE recording. Check chunk lengths
    // (including padding) so a header-only or truncated file cannot pass a probe.
    const size = data.readUInt32LE(4) + 8;
    if (size > maxAudioBytes || size < 44) throw new AppError('MODEL_OUTPUT_INVALID');
    if (data.length < size) return size;
    let validFormat = false;
    for (let offset = 12; offset + 8 <= size;) {
      const name = data.toString('ascii', offset, offset + 4);
      const length = data.readUInt32LE(offset + 4);
      offset += 8;
      if (offset + length > size) throw new AppError('MODEL_OUTPUT_INVALID');
      if (name === 'fmt ' && length >= 16) {
        validFormat = data.readUInt16LE(offset) === 1 && data.readUInt16LE(offset + 2) === 1
          && data.readUInt32LE(offset + 4) === 24000 && data.readUInt16LE(offset + 14) === 16;
      }
      if (name === 'data' && validFormat && length > 0 && length % 2 === 0) return size;
      offset += length + length % 2;
    }
    throw new AppError('MODEL_OUTPUT_INVALID');
  }
  if (format !== 'mp3') return 1;
  if (data.length < 4) return 4;
  let offset = 0;
  if (data.toString('ascii', 0, 3) === 'ID3') {
    if (data.length < 10) return 10;
    const size = data.subarray(6, 10);
    if (size.some(n => n > 127)) throw new AppError('MODEL_OUTPUT_INVALID');
    offset = 10 + size.reduce((v, n) => v * 128 + n, 0);
    if (offset > maxAudioBytes) throw new AppError('MODEL_OUTPUT_INVALID');
    if (data.length < offset + 4) return offset + 4;
  }
  return offset + mp3FrameSize(data.subarray(offset));
}
export async function* checkedAudio(source: AsyncIterable<Uint8Array>, format: string, signal: AbortSignal) {
  let total = 0, required = 1, started = false;
  const prefix: Uint8Array[] = [];
  for await (const part of source) {
    signal.throwIfAborted();
    if (!part.length) continue;
    total += part.length;
    if (total > maxAudioBytes) throw new AppError('MODEL_OUTPUT_INVALID');
    if (started) { yield part; continue; }
    prefix.push(part);
    if (total < required) continue;
    const head = Buffer.concat(prefix, total);
    required = prefixSize(head, format);
    if (total < required) continue;
    started = true;
    prefix.length = 0;
    yield head;
  }
  signal.throwIfAborted();
  if (!started || (format === 'pcm_s16le' && total % 2)) throw new AppError('MODEL_OUTPUT_INCOMPLETE');
}
