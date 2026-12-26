import type {Stats} from 'node:fs';
import {lstat,readdir,realpath} from 'node:fs/promises';
import {join,sep} from 'node:path';
import {validatePackagePath} from '../../infra/files/package-path.js';
import {WorldError} from './error.js';

export type PackageFile={path:string,stat:Stats};
export type ImportFileStage={root:string,format:'json'|'zip'};
function missing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

async function packageEntryName(directory: string, name: string) {
  const normalized = name.normalize('NFC');
  const matches = (await readdir(directory)).filter(entry => entry.normalize('NFC') === normalized);
  if (matches.length > 1) throw new WorldError('AMBIGUOUS_WORLD_PACKAGE_PATH');
  return matches[0];
}

export async function resolvePackagePath(root: string, relativePath: string): Promise<PackageFile> {
    const parts = validatePackagePath(relativePath).split('/');
    try {
      const rootStat = await lstat(root);
      if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new WorldError('INVALID_WORLD_DIRECTORY');
      root = await realpath(root);
      let current = root;
      let stat: Stats | undefined;
      for (let index = 0; index < parts.length; index++) {
        const name = await packageEntryName(current, parts[index]!);
        if (!name) throw new WorldError('WORLD_PACKAGE_FILE_NOT_FOUND');
        current = join(current, name);
        stat = await lstat(current);
        if (stat.isSymbolicLink() || (index < parts.length - 1 ? !stat.isDirectory() : !stat.isFile())) {
          throw new WorldError('INVALID_WORLD_PACKAGE_FILE');
        }
      }
      const actual = await realpath(current);
      if (!actual.startsWith(root + sep)) throw new WorldError('INVALID_WORLD_PACKAGE_PATH');
      return { path: actual, stat: stat! };
    } catch (error) {
      if (missing(error)) throw new WorldError('WORLD_PACKAGE_FILE_NOT_FOUND');
      throw error;
    }
  }


/** Author folders may also contain notes; only these three roots enter a world package. */
export const packageRoots = new Set(['world.json', 'components', 'assets']);

export async function listPackageDirectory(root: string, ignoreOtherRootEntries = false): Promise<string[]> {
  const rootStat = await lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new WorldError('INVALID_WORLD_DIRECTORY');
  const files: string[] = [], names = new Set<string>();
  const walk = async (prefix: string): Promise<void> => {
    for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
      if (!prefix && ignoreOtherRootEntries && !packageRoots.has(entry.name)) continue;
      const name = prefix ? prefix + '/' + entry.name : entry.name;
      try { validatePackagePath(name); }
      catch { throw new WorldError('INVALID_WORLD_PACKAGE_PATH', name); }
      const normalized = name.normalize('NFC').toLowerCase();
      if (names.has(normalized)) throw new WorldError('AMBIGUOUS_WORLD_PACKAGE_PATH', name);
      names.add(normalized);
      if (entry.isSymbolicLink()) throw new WorldError('INVALID_WORLD_PACKAGE_FILE', name);
      if (entry.isDirectory()) {
        if (!['assets', 'components'].includes(name) && !name.startsWith('assets/') && !name.startsWith('components/')) {
          throw new WorldError('INVALID_WORLD_PACKAGE_FILE', name);
        }
        await walk(name);
      } else if (entry.isFile()) {
        if (name !== 'world.json' && !name.startsWith('assets/') && !name.startsWith('components/')) {
          throw new WorldError('INVALID_WORLD_PACKAGE_FILE', name);
        }
        files.push(name);
      } else throw new WorldError('INVALID_WORLD_PACKAGE_FILE', name);
    }
  };
  await walk('');
  return files.sort();
}

