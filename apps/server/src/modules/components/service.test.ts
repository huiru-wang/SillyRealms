import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createComponentCatalog } from './service.js';

it('removes only retired package files on repeated workspace initialization', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sr-stage-upgrade-'));
  try {
    const directory = join(root, 'components/sillyrealms/stage-components');
    await mkdir(directory, { recursive: true });
    for (const file of ['ActionSuggestions.tsx', 'VisualNovel.tsx', 'Custom.tsx']) {
      await writeFile(join(directory, file), file);
    }

    const catalog = createComponentCatalog(root);
    await catalog.initialize();
    await catalog.initialize();

    const exports = ['ReadingPane', 'Stage', 'WorldStory'];
    expect((await catalog.readStagePackage()).map(item => item.id).sort()).toEqual(exports);
    expect((await readdir(directory)).sort()).toEqual(['Custom.tsx', ...exports.map(id => id + '.tsx')]);
    expect(await readFile(join(directory, 'Custom.tsx'), 'utf8')).toBe('Custom.tsx');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
