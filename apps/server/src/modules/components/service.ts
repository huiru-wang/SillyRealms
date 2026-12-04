import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageExports, stagePackage } from '../../../../../packages/sr-ui-compiler/src/stage-package.js';

const defaultRoot = fileURLToPath(new URL('../../../../../data/components/', import.meta.url));

/** Only the published TSX exports are served. The component catalog is independent of worlds. */
export function createComponentCatalog(dataRoot: string, bundledRoot = defaultRoot) {
  const bundled = resolve(bundledRoot, stagePackage);
  const directory = resolve(dataRoot, 'components', stagePackage);

  async function read(directory: string) {
    return Promise.all(stageExports.map(async id => {
      const file = join(directory, id + '.tsx');
      if (!(await lstat(file)).isFile()) throw Error('Invalid component file: ' + file);
      return { id, component: await readFile(file, 'utf8') };
    }));
  }

  async function initialize() {
    const sources = await read(bundled);
    let parent = resolve(dataRoot);
    for (const segment of ['components', ...stagePackage.split('/')]) {
      parent = join(parent, segment);
      await mkdir(parent, { recursive: true });
      if (!(await lstat(parent)).isDirectory()) throw Error('Invalid component directory: ' + parent);
    }
    for (const name of ['ActionSuggestions.tsx', 'VisualNovel.tsx']) {
      await rm(join(directory, name), { force: true });
    }
    if (directory === bundled) return;
    // On an alternate data root synchronize the shipped exports before accepting requests.
    for (const { id, component } of sources) {
      const file = join(directory, id + '.tsx');
      const stat = await lstat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (stat && !stat.isFile()) throw Error('Invalid component file: ' + file);
      if (stat && await readFile(file, 'utf8') === component) continue;
      const temp = file + '.' + randomUUID();
      try {
        await writeFile(temp, component, { flag: 'wx' });
        await rename(temp, file);
      } finally {
        await rm(temp, { force: true });
      }
    }
  }

  return { initialize, readStagePackage: () => read(directory) };
}
