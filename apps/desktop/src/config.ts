import { posix, win32 } from 'node:path';

export * from '../../../scripts/runtime-origins.ts';

export function desktopDataRoot(platform: NodeJS.Platform, home: string, localAppData?: string) {
  if (platform === 'darwin') return posix.join(home, 'Library', 'Application Support', 'SillyRealms', 'data');
  if (platform === 'win32' && localAppData && win32.isAbsolute(localAppData)) return win32.join(localAppData, 'SillyRealms', 'data');
  throw Error('无法定位当前用户的桌面应用数据目录');
}
