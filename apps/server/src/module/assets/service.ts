import { parseAssetPath, validatePackagePath } from '@sillyrealms/sdk/assets';
import type { WorldService } from '../../domains/worlds/index.js';
import type { PluginService } from '../../domains/plugins/index.js';
import { cleanAbandonedAssetBatches, type AssetBatch, type AssetPayload, type AssetBody } from '../../platform/asset-file-write.js';
import type { pluginMediaReader } from '../../domains/plugins/index.js';
import { mediaType } from '../../platform/media-type.js';
import { AppError } from '../../platform/errors.js';

type AssetOwner = { kind: 'world' | 'plugin'; id: string };

export function createAssetService(worlds: Pick<WorldService, 'writeAsset' | 'openPackageFile'>, plugins: Pick<PluginService, 'writeMedia'>,
  readPlugin: ReturnType<typeof pluginMediaReader>, dataRoot: string) {
  async function publish(owner: AssetOwner, relativePath: string, body: AssetPayload, signal?: AbortSignal, check?: () => void) {
    const world = owner.kind === 'world';
    const path = world ? 'assets/' + relativePath : relativePath;
    const qualified = (world ? 'worlds/' : 'plugins/') + owner.id + '/' + path;
    try {
      validatePackagePath(relativePath);
      const target = parseAssetPath(qualified);
      if (target.id !== owner.id || target.path !== path) throw Error();
    } catch {
      throw new AppError('INVALID_REQUEST', '资源路径无效');
    }
    let created: boolean;
    try {
      created = world ? await worlds.writeAsset(owner.id, path, body, signal, check)
        : await plugins.writeMedia(owner.id, path, body, signal, check);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code && ['EACCES', 'ENOSPC', 'EDQUOT', 'EROFS', 'EIO', 'EXDEV', 'EPERM'].includes(code)) {
        throw new AppError('STORAGE_UNAVAILABLE');
      }
      throw error;
    }
    return {created, assetPath:'sr-asset://' + (world ? path : qualified)};
  }
  return {
    publish,
    cleanAbandonedBatches: () => cleanAbandonedAssetBatches(dataRoot),
    async writeBatch(owner: AssetOwner, directory: string, files: AssetBatch['files'], signal: AbortSignal, check: () => void) {
      const {assetPath} = await publish(owner, directory, {files}, signal, check);
      return files.map(file => assetPath + '/' + file.name);
    },
    async openReference(assetPath: string, worldId: string, signal: AbortSignal) {
      let target;
      try {
        if (!assetPath.startsWith('sr-asset://')) throw Error();
        const path = assetPath.slice('sr-asset://'.length);
        target = parseAssetPath(path.startsWith('assets/') || path.startsWith('components/')
          ? 'worlds/' + worldId + '/' + path : path);
      } catch { throw new AppError('INVALID_REQUEST', '资源路径无效'); }
      try {
        const file = target.type === 'worlds' ? await worlds.openPackageFile(target.id, target.path, signal)
          : await readPlugin(target.id, target.path, signal);
        return {body:file.body, size:file.size, mimeType:mediaType(file.filename)};
      } catch (error) {
        if (['ENOENT','ENOTDIR','ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) throw new AppError('NOT_FOUND');
        throw error;
      }
    },
    async write(owner: AssetOwner, relativePath: string, body: AssetBody, signal?: AbortSignal, check?: () => void) {
      return (await publish(owner, relativePath, body, signal, check)).assetPath;
    },
  };
}
