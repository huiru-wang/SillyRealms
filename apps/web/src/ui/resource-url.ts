import { parseAssetPath, parseSRAssetUri, validateExternalAsset } from './asset-url.js';

export function resourceOrigin(base: string | null | undefined, origin?: string | null) {
  if (base) {
    const url = validateExternalAsset(base);
    if (!/^\/api\/v1\/assets\/worlds\/[a-z0-9][a-z0-9_-]{0,127}\/$/.test(url.pathname) || url.search || url.hash)
      throw new Error('世界资源地址无效');
    return url.origin;
  }
  if (!origin || validateExternalAsset(origin).origin !== origin) throw new Error('缺少宿主资源地址');
  return origin;
}

export function resolveAssetUrl(uri: string | null | undefined, base?: string | null, origin?: string | null) {
  if (uri == null) return null;
  if (!uri.startsWith('sr-asset://')) return validateExternalAsset(uri).href;
  const path = uri.slice('sr-asset://'.length);
  if (path.startsWith('assets/')) {
    if (!base) throw new Error('包内资源不可用：缺少当前世界的资源地址');
    resourceOrigin(base, origin);
    return base + parseSRAssetUri(uri, 'assets').split('/').map(encodeURIComponent).join('/');
  }
  parseAssetPath(path);
  return resourceOrigin(base, origin) + '/api/v1/assets/' + path.split('/').map(encodeURIComponent).join('/');
}
