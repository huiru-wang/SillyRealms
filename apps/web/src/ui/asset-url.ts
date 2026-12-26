export const ASSET_WRITE_LIMIT = 100_000_000;

/** Portable package paths are decoded text, never URL-encoded filesystem paths. */
export type PackageRoot = 'assets' | 'components';
const forbiddenPath = /[\\\u0000-\u001f\u007f%?#:*"<>|]/u;
const reservedName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const byteLength = (value: string) => new TextEncoder().encode(value).byteLength;

export function validatePackagePath(path: string, root?: PackageRoot): string {
  if (typeof path !== 'string' || !path || path.startsWith('/') ||
      forbiddenPath.test(path) || byteLength(path) > 4096) {
    throw new Error('包内路径无效');
  }
  const segments = path.split('/');
  if (segments.some(segment => !segment || segment === '.' || segment === '..' ||
      /[. ]$/.test(segment) || reservedName.test(segment) || byteLength(segment) > 255)) {
    throw new Error('包内路径包含无效的文件名');
  }
  if (root && (segments[0] !== root || segments.length < 2)) {
    throw new Error('包内路径必须位于 ' + root + '/ 目录下');
  }
  return path;
}

export function parseSRAssetUri(uri: string, root?: PackageRoot): string {
  if (typeof uri !== 'string' || !uri.startsWith('sr-asset://')) {
    throw new Error('包内资源必须使用 sr-asset://');
  }
  // Do not use URL.pathname here: the standard URL parser treats assets as a host.
  const path = validatePackagePath(uri.slice('sr-asset://'.length), root);
  if (!root && !path.startsWith('assets/') && !path.startsWith('components/')) {
    throw new Error('包内资源必须位于 assets/ 或 components/ 目录下');
  }
  return path;
}

/** Relative to /api/v1/assets; IDs are stored in their canonical (unescaped) form. */
export function parseAssetPath(path: string) {
  const segments = validatePackagePath(path).split('/');
  const [type, id, name] = segments;
  if (type === 'worlds' && /^[a-z0-9][a-z0-9_-]{0,127}$/.test(id ?? '') && segments.length >= 3) {
    return { type, id: id!, path: segments.slice(2).join('/') } as const;
  }
  if (type === 'plugins' && /^[a-z0-9][a-z0-9_-]*$/.test(id ?? '') &&
      /^[a-z0-9][a-z0-9_-]*$/.test(name ?? '') && segments.length >= 4) {
    return { type, id: id! + '/' + name!, path: segments.slice(3).join('/') } as const;
  }
  throw new Error('资源路径无效');
}

export function parseAssetRequestPath(pathname: string) {
  const prefix = '/api/v1/assets/';
  if (!pathname.startsWith(prefix)) throw new Error('资源地址无效');
  const path = pathname.slice(prefix.length);
  if (/%2f/i.test(path)) throw new Error('资源路径无效');
  return parseAssetPath(decodeURIComponent(path));
}

export function validateExternalAsset(value: string): URL {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      /[\u0000-\u001f\u007f]/u.test(value)) throw new Error('资源地址必须使用 HTTP(S)');
  return url;
}
