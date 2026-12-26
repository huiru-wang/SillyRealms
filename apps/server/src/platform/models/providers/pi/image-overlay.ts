import { inflateSync } from 'node:zlib';
import { mediaLimit } from '../media.js';
import { invalid } from './definition.js';

function paeth(a: number, b: number, c: number) {
  const p = a + b - c,
    x = Math.abs(p - a),
    y = Math.abs(p - b),
    z = Math.abs(p - c);
  return x <= y && x <= z ? a : y <= z ? b : c;
}

// The media reader already checked PNG framing and CRCs. Inspect the relevant
// samples before making a billable edit. Bound inflation, including row filters.
export function checkOverlayPixels(png: Buffer, alpha: boolean) {
  const width = png.readUInt32BE(16),
    height = png.readUInt32BE(20);
  const depth = png[24]!,
    color = png[25]!;
  const channels = [1, 0, 3, 0, 2, 0, 4][color];
  if (!channels || png[28] !== 0 || !(depth === 8 || depth === 16 || (color === 0 && [1, 2, 4].includes(depth))))
    return invalid('需要非交错灰度或 RGB PNG 指示图');
  if (alpha && color !== 4 && color !== 6) invalid('指示图需要透明通道');
  const stride = Math.ceil((width * channels * depth) / 8) + 1;
  const length = stride * height;
  if (!length || length > mediaLimit) invalid('指示图解码尺寸超限');
  const chunks: Buffer[] = [];
  for (let i = 8; i + 12 <= png.length; ) {
    const end = i + 8 + png.readUInt32BE(i);
    if (png.toString('ascii', i + 4, i + 8) === 'IDAT') chunks.push(png.subarray(i + 8, end));
    i = end + 4;
  }
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(chunks), { maxOutputLength: length });
  } catch {
    return invalid('无法解码指示图');
  }
  if (raw.length !== length) invalid('指示图像素数据不完整');
  const pixel = Math.ceil((channels * depth) / 8);
  let editable = false;
  for (let start = 0; start < length; start += stride) {
    const filter = raw[start]!;
    if (filter > 4) invalid('指示图过滤器无效');
    if (editable) continue;
    for (let i = start + 1; i < start + stride; i++) {
      const a = i > start + pixel ? raw[i - pixel]! : 0;
      const b = start ? raw[i - stride]! : 0;
      const c = start && i > start + pixel ? raw[i - pixel - stride]! : 0;
      const delta =
        filter === 4 ? paeth(a, b, c) : filter === 3 ? (a + b) >> 1 : filter === 2 ? b : filter === 1 ? a : 0;
      raw[i] = (raw[i]! + delta) & 255;
    }
    for (let x = 0; x < width && !editable; x++) {
      const i = start + 1 + Math.floor((x * channels * depth) / 8);
      if (alpha) {
        const last = i + pixel - 1;
        editable = raw[last] === 0 && (depth === 8 || raw[last - 1] === 0);
      } else if (depth < 8) editable = Boolean(raw[i]! & (128 >> (x * depth) % 8));
      else editable = raw[i]! > 127 && (channels < 3 || (raw[i + depth / 8]! > 127 && raw[i + depth / 4]! > 127));
    }
  }
  if (!editable) invalid(alpha ? '指示图需要全透明区域' : '蒙版需要白色编辑区域');
}
