import { parseAssetRequestPath } from '@sillyrealms/sdk/assets';

/** Untrusted component documents may load public files, never call management APIs. */
export function isAssetRead(method: string, pathname: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false;
  try { parseAssetRequestPath(pathname); return true; }
  catch { return false; }
}

export function allowApiOrigin(origin: string | undefined, requestUrl: string, method: string, webOrigin: string): boolean {
  const url = new URL(requestUrl);
  if (isAssetRead(method, url.pathname)) return true;
  return origin === undefined || origin === url.origin || origin === webOrigin;
}

export function parseWebOrigin(value: string): string {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value || url.username || url.password) throw new Error('Invalid SERVER_WEB_ORIGIN');
  return url.origin;
}
