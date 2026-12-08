import { z } from 'zod';

export const pluginId = z.string().regex(/^[a-z0-9][a-z0-9_-]*\/[a-z0-9][a-z0-9_-]*$/);
export const pluginVersion = z.string().regex(/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/);

// Plugin manifests also accept prerelease and build suffixes. Build metadata has no precedence.
export function comparePluginVersions(left: string, right: string) {
  const parse = (version: string) => {
    const release = version.split('+', 1)[0]!;
    const dash = release.indexOf('-');
    const core = dash < 0 ? release : release.slice(0, dash);
    return {core: core.split('.').map(n => BigInt(n)), pre: dash < 0 ? [] : release.slice(dash + 1).split('.')};
  };
  const a = parse(left), b = parse(right);
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i]) return a.core[i]! > b.core[i]! ? 1 : -1;
  }
  if (a.pre.length === 0 && b.pre.length > 0) return 1;
  if (b.pre.length === 0 && a.pre.length > 0) return -1;
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i]!, y = b.pre[i]!;
    if (x === y) continue;
    const numericX = /^\d+$/.test(x), numericY = /^\d+$/.test(y);
    if (numericX !== numericY) return numericX ? -1 : 1;
    if (!numericX) return x < y ? -1 : 1;
    const nx = BigInt(x), ny = BigInt(y);
    if (nx !== ny) return nx < ny ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}
