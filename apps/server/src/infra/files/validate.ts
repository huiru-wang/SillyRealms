import {crc32} from 'node:zlib';
import {completeGif,staticSvg} from './image-formats.js';
export function validateMedia(bytes:Uint8Array,mimeType:string) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!b.length || b.length > 64*1024*1024) throw Error('INVALID_MEDIA');
  const riff = b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.readUInt32LE(4) + 8 === b.length;
  let matches = false;
  switch (mimeType) {
    case 'image/gif':
      matches = completeGif(b);
      break;
    case 'image/svg+xml':
      matches = staticSvg(b);
      break;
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
  if(!matches)throw Error('INVALID_MEDIA');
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
