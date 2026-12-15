import { publishAsset, stageAsset, type AssetPayload } from '../../platform/asset-file-write.js';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { validatePackagePath } from '@sillyrealms/sdk/assets';
import { downloadFile } from '../../platform/file-body.js';
import { AppError } from '../../platform/errors.js';
import { pluginId } from '../../shared/plugin-identity.js';

/** Read only the plugin's runtime media tree. The installed code tree is separate. */
export function pluginMediaReader(dataRoot: string) {
  return async (id: string, path: string, signal?: AbortSignal, range?: string) => {
    pluginId.parse(id);
    const parts = ['plugin-data', ...id.split('/'), 'media', ...validatePackagePath(path).split('/')];
    let current = await realpath(dataRoot);
    for (const segment of parts.slice(0, -1)) {
      current = join(current, segment);
      if (!(await lstat(current)).isDirectory()) throw new AppError('NOT_FOUND');
    }
    const target = join(current, parts.at(-1)!);
    // An atomic replacement can land between lstat and open. Reopen that path
    // while retaining the same inode verification as a stable read.
    for (;;) {
      signal?.throwIfAborted();
      const before = await lstat(target);
      if (!before.isFile()) throw new AppError('NOT_FOUND');
      const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await file.stat();
        if (!stat.isFile() || await realpath(target) !== target) throw new AppError('NOT_FOUND');
        if (before.dev === stat.dev && before.ino === stat.ino) {
          return downloadFile(file, stat.size, basename(path), signal, range);
        }
      } catch (error) {
        await file.close();
        throw error;
      }
      await file.close();
    }
  };
}

export function writePluginMedia(dataRoot: string, id: string, path: string, body: AssetPayload,
  guard: () => void, signal?: AbortSignal) {
  pluginId.parse(id);
  const parts = ['plugin-data', ...id.split('/'), 'media', ...validatePackagePath(path).split('/')];
  guard();
  return stageAsset(dataRoot, body, signal, file => publishAsset(file, dataRoot, parts, () => {
    signal?.throwIfAborted();
    guard();
  }));
}
