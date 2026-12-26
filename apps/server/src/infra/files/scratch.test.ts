import { access, mkdir, rename, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createScratch } from './scratch.js';

it('cleans only its own directory and releases once', async () => {
  const a = await createScratch(), b = await createScratch();
  try {
    expect(a.root).not.toEqual(b.root);
    await symlink(b.root, join(a.root, 'link'));
    await writeFile(join(b.root, 'keep'), 'keep');
    await Promise.all([a.dispose(), a.dispose()]);
    await expect(access(a.root)).rejects.toMatchObject({code:'ENOENT'});
    await access(join(b.root, 'keep'));
  } finally { await b.dispose(); }
});

it.each(['link','directory'])('refuses replaced %s', async replacement => {
  const owner = await createScratch(), other = await createScratch();
  try {
    await rename(owner.root, join(other.root,'moved'));
    if (replacement === 'link') await symlink(other.root, owner.root);
    else await mkdir(owner.root);
    await expect(owner.dispose()).rejects.toThrow('ownership');
    await access(owner.root);
    await rename(owner.root, join(other.root,'replacement'));
  } finally { await other.dispose(); }
});
