import type { NarrativeOutput } from '../../../modules/sessions/service.js';

/** Capture the envelope for the run. Reading pages and resolving actors belong to the VN player. */
export function captureVisualNovel(text: string): NarrativeOutput['vn'] {
  const markers = text.matchAll(/<\/?vn(?=[^a-z0-9_]|$)/gi);
  const first = markers.next().value;
  if (!first) return undefined;
  const last = markers.next().value;
  if (first[0].startsWith('</') || !last?.[0].startsWith('</') || !markers.next().done) return { status: 'invalid_tag' };
  const opening = /<vn(?:\s+[\w:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*>/iy;
  const closing = /<\/vn\s*>/iy;
  opening.lastIndex = first.index;
  closing.lastIndex = last.index;
  if (!opening.test(text) || !closing.test(text)) return { status: 'invalid_tag' };
  return { status: 'success', rawXml: text.slice(first.index, closing.lastIndex) };
}
