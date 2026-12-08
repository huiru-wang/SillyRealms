import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { fromBufferPromise } from 'yauzl';
import { validatePackagePath } from '@sillyrealms/sdk/assets';
import { pluginId } from '../../shared/plugin-identity.js';

export const MAX_PLUGIN_ZIP = 16 * 1024 * 1024;
const maxExpanded = 32 * 1024 * 1024;
const stagePrefix = '.sr-plugin-install-';

async function directory(path: string) {
  await mkdir(path, {recursive: true, mode: 0o700});
  if (!(await lstat(path)).isDirectory()) throw Error('无效的插件目录');
}

function restoreReplacement(root: string, stage: string, id: string, hadTarget: boolean) {
  const target = join(root, id);
  const backup = join(stage, 'previous');
  const source = join(stage, 'packages', id);
  if (existsSync(backup)) {
    if (existsSync(target)) renameSync(target, source);
    renameSync(backup, target);
  } else if (!hadTarget && !existsSync(source) && existsSync(target)) {
    renameSync(target, source);
  }
}

export async function cleanInstallStages(root: string, committedRevision: (id: string) => string | undefined) {
  await directory(root);
  for (const entry of await readdir(root, {withFileTypes: true})) {
    if (entry.isDirectory() && /^\.sr-plugin-install-[a-zA-Z0-9]{6}$/.test(entry.name)) {
      const stage = join(root, entry.name);
      const journal = join(stage, 'replacement.json');
      if (existsSync(journal)) {
        const {id, previousRevision, hadTarget} = JSON.parse(readFileSync(journal, 'utf8'));
        pluginId.parse(id);
        validatePackagePath(id);
        if ((previousRevision !== null && typeof previousRevision !== 'string') || typeof hadTarget !== 'boolean') throw Error('无效的插件覆盖记录');
        if ((committedRevision(id) ?? null) === previousRevision) {
          await directory(dirname(join(root, id)));
          restoreReplacement(root, stage, id, hadTarget);
        }
      }
      await rm(stage, {recursive: true, force: true});
    }
  }
}

export async function stageArchive(root: string, bytes: Uint8Array) {
  if (bytes.byteLength > MAX_PLUGIN_ZIP) throw Error('插件 ZIP 文件过大');
  await directory(root);
  const stage = await mkdtemp(join(root, stagePrefix));
  const unpacked = join(stage, 'unpacked');
  let recoveryRequired = false;
  const cleanup = async () => {
    if (!recoveryRequired) await rm(stage, {recursive: true, force: true});
  };
  try {
    await directory(unpacked);
    const zip = await fromBufferPromise(Buffer.from(bytes), {lazyEntries: true, strictFileNames: true});
    try {
      if (zip.entryCount > 1024) throw Error('插件 ZIP 条目过多');
      const seen = new Set<string>();
      const aliases = new Map<string, string>();
      let total = 0;
      for await (const entry of zip.eachEntry()) {
        const dir = entry.fileName.endsWith('/');
        const path = validatePackagePath(dir ? entry.fileName.slice(0, -1) : entry.fileName);
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (entry.isEncrypted() || (mode && mode !== (dir ? 0o040000 : 0o100000))) throw Error('非法插件 ZIP 条目');
        if (seen.has(path)) throw Error('插件 ZIP 路径重复');
        seen.add(path);
        let prefix = '';
        for (const part of path.split('/')) {
          prefix = prefix ? prefix + '/' + part : part;
          const key = prefix.normalize('NFC').toLowerCase();
          if (aliases.has(key) && aliases.get(key) !== prefix) throw Error('插件 ZIP 路径冲突');
          aliases.set(key, prefix);
        }
        total += entry.uncompressedSize;
        if (total > maxExpanded || (dir && entry.uncompressedSize)) throw Error('插件 ZIP 解压大小无效');
        const target = join(unpacked, path);
        if (dir) { await directory(target); continue; }
        await directory(dirname(target));
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of await zip.openReadStreamPromise(entry)) {
          size += chunk.length;
          if (size > entry.uncompressedSize) throw Error('插件文件大小无效');
          chunks.push(chunk);
        }
        const data = Buffer.concat(chunks);
        if (size !== entry.uncompressedSize || crc32(data) !== entry.crc32) throw Error('插件文件校验失败');
        await writeFile(target, data, {flag: 'wx', mode: 0o600});
      }
    } finally { zip.close(); }
    const id = pluginId.parse(JSON.parse(await readFile(join(unpacked, 'manifest.json'), 'utf8')).id);
    validatePackagePath(id);
    const sourceRoot = join(stage, 'packages');
    const source = join(sourceRoot, id);
    await directory(dirname(source));
    await rename(unpacked, source);
    const target = join(root, id);
    function targetIdentity() {
      if (!lstatSync(dirname(target)).isDirectory()) throw Error('无效的插件目录');
      const stat = lstatSync(target, {bigint:true, throwIfNoEntry:false});
      if (!stat) return null;
      if (!stat.isDirectory()) throw Error('插件目标目录已占用');
      return [stat.dev, stat.ino, stat.ctimeNs].join(':');
    }
    async function checkTarget() {
      await directory(dirname(target));
      return targetIdentity();
    }
    async function publish() {
      if (targetIdentity() !== null) throw Error('插件目标目录已占用');
      await rename(source, target);
    }
    // Keep the directory swap and the SQLite commit in one synchronous turn.
    function replace<T>(previousRevision: string | null, expectedTarget: string | null, commit: () => T) {
      if (targetIdentity() !== expectedTarget) throw Error('插件目标目录已变化');
      const hadTarget = expectedTarget !== null;
      const journal = join(stage, 'replacement.json');
      writeFileSync(journal + '.tmp', JSON.stringify({id, previousRevision, hadTarget}), {flag:'wx'});
      renameSync(journal + '.tmp', journal);
      recoveryRequired = true;
      try {
        if (hadTarget) renameSync(target, join(stage, 'previous'));
        renameSync(source, target);
        const result = commit();
        recoveryRequired = false;
        return result;
      } catch (error) {
        restoreReplacement(root, stage, id, hadTarget);
        recoveryRequired = false;
        throw error;
      }
    }
    const digest = createHash('sha256').update(bytes).digest('hex');
    return {id, digest, sourceRoot, checkTarget, publish, replace, cleanup};
  } catch (error) {
    await cleanup();
    throw error;
  }
}
