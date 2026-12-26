/// <reference path="./sax.d.ts" />
import sax from 'sax';

const svgNS = 'http://www.w3.org/2000/svg';
const elements = new Set([
  'svg',
  'g',
  'defs',
  'title',
  'desc',
  'path',
  'rect',
  'circle',
  'ellipse',
  'polygon',
  'polyline',
  'line',
  'text',
  'tspan',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'mask',
  'pattern',
  'marker',
]);
const attributes = new Set(
  (
    'id class viewBox width height version preserveAspectRatio x y x1 y1 x2 y2 cx cy r rx ry fx fy ' +
    'dx dy d points transform transform-origin fill fill-rule fill-opacity stroke stroke-width stroke-linejoin ' +
    'stroke-linecap stroke-miterlimit stroke-dasharray stroke-dashoffset stroke-opacity opacity color ' +
    'clip-path clip-rule clipPathUnits mask maskUnits maskContentUnits gradientUnits gradientTransform ' +
    'spreadMethod stop-color stop-opacity offset font-family font-weight font-size font-style text-anchor ' +
    'textLength lengthAdjust letter-spacing word-spacing dominant-baseline alignment-baseline ' +
    'vector-effect paint-order shape-rendering patternUnits patternContentUnits patternTransform ' +
    'refX refY markerWidth markerHeight markerUnits orient marker-start marker-end marker-mid role aria-label'
  ).split(' '),
);

// Static drawing subset only. Never resolve entities, load embedded documents or evaluate CSS.
export function staticSvg(bytes: Buffer): boolean {
  if (bytes.length > 8 * 1024 * 1024) return false;
  try {
    const xml = new TextDecoder('utf-8', { fatal: true })
      .decode(bytes)
      .replace(/^<\?xml\s+version=["']1\.0["'](?:\s+encoding=["']utf-8["'])?\s*\?>/i, '');
    if (/<[?!]/.test(xml.replace(/<!--[\s\S]*?-->/g, ''))) return false;
    const fail = () => {
      throw Error('INVALID_MEDIA');
    };
    const parser = sax.parser(true, { strictEntities: true });
    let count = 0,
      depth = 0;
    parser.onerror = parser.ondoctype = parser.onprocessinginstruction = fail;
    parser.onopentag = (el) => {
      if (!depth && (count || el.name !== 'svg' || el.attributes.xmlns !== svgNS)) fail();
      if (++count > 50000 || ++depth > 64 || !elements.has(el.name)) fail();
      for (const [name, value] of Object.entries(el.attributes)) {
        if (name === 'xmlns' && value === svgNS) continue;
        if (name === 'xmlns:xlink' && value === 'http://www.w3.org/1999/xlink') continue;
        if (name === 'xml:space' && /^(default|preserve)$/.test(value)) continue;
        if (!attributes.has(name) || /[\\@{};]|\/\*|:\/\//.test(value)) fail();
        if (/url\s*\(/i.test(value) && !/^url\(#[a-zA-Z_][\w.-]*\)$/.test(value)) fail();
      }
    };
    parser.onclosetag = () => {
      depth--;
    };
    parser.write(xml).close();
    return count > 0 && depth === 0;
  } catch {
    return false;
  }
}

// Walk color tables, extension subblocks and each image descriptor. Bound the
// decoded canvas per frame, including GIFs that encode only small dirty regions.
export function completeGif(bytes: Buffer): boolean {
  if (bytes.length < 14 || !/^GIF8[79]a$/.test(bytes.toString('latin1', 0, 6))) return false;
  const width = bytes.readUInt16LE(6),
    height = bytes.readUInt16LE(8);
  if (!width || !height) return false;
  const table = (flag: number) => (flag & 128 ? 6 << (flag & 7) : 0);
  const global = table(bytes[10]!);
  let pos = 13 + global,
    frames = 0;
  while (pos < bytes.length) {
    const marker = bytes[pos++];
    if (marker === 0x3b) return frames > 0 && pos === bytes.length;
    if (marker === 0x21) {
      if (pos >= bytes.length) return false;
      const label = bytes[pos++];
      if (label === 0xf9 && (bytes[pos] !== 4 || bytes[pos + 5] !== 0)) return false;
    } else if (marker === 0x2c) {
      if (pos + 9 > bytes.length || ++frames > 16 || frames * width * height > 64 * 1024 * 1024) return false;
      const w = bytes.readUInt16LE(pos + 4),
        h = bytes.readUInt16LE(pos + 6);
      if (!w || !h || bytes.readUInt16LE(pos) + w > width || bytes.readUInt16LE(pos + 2) + h > height) return false;
      const local = table(bytes[pos + 8]!);
      if (!global && !local) return false;
      pos += 9 + local;
      const codeSize = bytes[pos++];
      if (!codeSize || codeSize < 2 || codeSize > 8 || !bytes[pos]) return false;
    } else return false;
    while (pos < bytes.length && bytes[pos]) pos += 1 + bytes[pos]!;
    if (pos++ >= bytes.length) return false;
  }
  return false;
}
