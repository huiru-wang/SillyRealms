import { createHash } from 'node:crypto';
import type { FileDownload } from '../file-body.js';
import { mediaType } from '../media-type.js';

function downloadDisposition(filename: string): string {
  const fallback = /^[\x20-\x7e]+$/.test(filename) ? filename.replace(/["\\\\]/g, '_') : 'world.zip';
  const base = 'attachment; filename="' + fallback + '"';
  if (fallback === filename) return base;
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
  return base + "; filename*=UTF-8''" + encoded;
}

export async function fileResponse(file: FileDownload, head: boolean, attachment = false): Promise<Response> {
  const type = mediaType(file.filename);
  const headers = new Headers({
    'Content-Type': type,
    'Content-Length': String(file.size),
    'X-Content-Type-Options': 'nosniff',
    'Access-Control-Allow-Origin': '*',
    // A package document opened directly must not become a privileged application page.
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  });
  if (attachment) headers.set('Content-Disposition', downloadDisposition(file.filename));
  if (file.range === 'unsatisfiable') {
    await file.body.cancel();
    headers.set('Content-Range', 'bytes */' + file.size);
    headers.set('Content-Length', '0');
    return new Response(null, { status: 416, headers });
  }
  const status = file.range ? 206 : 200;
  if (file.range) {
    const { start, end } = file.range;
    headers.set('Content-Range', `bytes ${start}-${end}/${file.size}`);
    headers.set('Content-Length', String(end - start + 1));
  }
  if (head) {
    await file.body.cancel();
    return new Response(null, { status, headers });
  }
  return new Response(file.body, { status, headers });
}

export async function cachedFileResponse(file: FileDownload, getIdentity: () => string,
  head: boolean, ifNoneMatch?: string, attachment = false): Promise<Response> {
  let identity: string;
  try { identity = getIdentity(); }
  catch (error) {
    await file.body.cancel().catch(() => {});
    throw error;
  }
  const etag = '"' + createHash('sha256').update(identity).digest('hex') + '"';
  if (ifNoneMatch?.split(',').some(value => value.trim().replace(/^W\//, '') === etag || value.trim() === '*')) {
    await file.body.cancel();
    return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' } });
  }
  const response = await fileResponse(file, head, attachment);
  response.headers.set('ETag', etag);
  response.headers.set('Cache-Control', 'no-cache');
  return response;
}
