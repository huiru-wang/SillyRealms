import { expect, test } from 'vitest';
import { validateMedia } from './validate.js';

test('static SVG permits local gradients and blocks active or remote markup', () => {
  const check = (content: string) =>
    validateMedia(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">' + content + '</svg>'), 'image/svg+xml');
  check(
    '<defs><linearGradient id="g"><stop offset="0" stop-color="#111"/></linearGradient></defs><path fill="url(#g)" d="M0 0L1 1"/>',
  );
  for (const content of [
    '<script>alert(1)</script>',
    '<g onload="alert(1)"/>',
    '<a href="https://bad"/>',
    '<image href="data:image/svg+xml,..."/>',
    '<path fill="url(//example.org/p)"/>',
    '<path fill="u&#114;l(//example.org)"/>',
    '<path style="fill:url(//bad)"/>',
    '<foreignObject/>',
    '<animate/>',
    '<use href="#g"/>',
    '<!DOCTYPE svg>',
    '<?xml-stylesheet href="bad"?>',
    '<g>'.repeat(65) + '</g>'.repeat(65),
    '</svg><svg>',
    '<g>',
    '<path xmlns="https://external"/>',
  ])
    expect(() => check(content)).toThrow('INVALID_MEDIA');
});

test('GIF checks all frame boundaries, count, dimensions and exact trailer', () => {
  const single = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64');
  const frame = single.subarray(19, -1);
  const animated = Buffer.concat([single.subarray(0, 19), frame, frame, Buffer.of(59)]);
  validateMedia(animated, 'image/gif');
  const oversized = Buffer.from(animated);
  oversized.writeUInt32LE(0xffffffff, 6);
  for (const bytes of [
    oversized,
    animated.subarray(0, -1),
    Buffer.concat([animated, Buffer.of(0)]),
    Buffer.concat([single.subarray(0, 19), ...Array(17).fill(frame), Buffer.of(59)]),
    Buffer.concat([single.subarray(0, 19), Buffer.of(59)]),
  ])
    expect(() => validateMedia(bytes, 'image/gif')).toThrow('INVALID_MEDIA');
});
