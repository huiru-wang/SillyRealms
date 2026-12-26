import { lstat, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface Scratch {
  readonly root: string;
  dispose(): Promise<void>;
}

export async function createScratch(): Promise<Scratch> {
  const parent = await realpath(tmpdir());
  const root = await mkdtemp(join(parent, 'sr-probe-'));
  const original = await lstat(root, { bigint: true });
  let disposal: Promise<void> | undefined;

  async function removeOwnedDirectory() {
    const current = await lstat(root, { bigint: true });
    if (!current.isDirectory() || current.dev !== original.dev || current.ino !== original.ino) {
      throw new Error('Scratch ownership changed');
    }
    await rm(root, { recursive: true });
  }

  return { root, dispose: () => disposal ??= removeOwnedDirectory() };
}
